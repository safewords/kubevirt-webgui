<script setup lang="ts">
/**
 * Import from Proxmox: sign in to a Proxmox VE host, pick a stopped VM, review
 * how its settings map to KubeVirt, and copy it. The server streams the disks
 * straight from Proxmox storage into CDI, with live progress in the
 * task viewer.
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  faServer, faPlug, faListUl, faSliders, faHardDrive, faNetworkWired, faClipboardCheck,
  faFileImport, faKey, faShieldHalved, faTriangleExclamation, faRotate, faRightFromBracket,
} from '@fortawesome/free-solid-svg-icons'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import YamlEditor from '@/components/common/YamlEditor.vue'
import { gateway, errorMessage } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { openTaskLog } from '@/services/dialogs'
import { useCluster } from '@/stores/cluster'
import { useWatch } from '@/stores/watch'
import { useInventory } from '@/plugins/core/inventory'
import { bytes, isDnsLabel } from '@/util/format'
import { routeTo } from '@/util/nav'
import FormRow from '@/plugins/core/create/FormRow.vue'
import WizardFrame from '@/plugins/core/create/WizardFrame.vue'
import { useDiscard } from '@/plugins/core/create/discard'
import { useSteps, type Problems } from '@/plugins/core/create/steps'
import NamespaceSelect from '@/plugins/core/create/NamespaceSelect.vue'
import { ensureNamespace, isNewNamespace } from '@/plugins/core/create/namespaces'
import StorageClassSelect from '@/plugins/core/create/StorageClassSelect.vue'
import { useCpuModels } from '@/plugins/core/create/cpuModels'
import { KUBEVIRT_NIC_MODELS, buildImport, dataVolumeName, initialModel, problems as mappingProblems, toYaml, warnings, type ImportModel, type NicAttach, type PveVmDetail } from './mapping'

const emit = defineEmits<{ close: [result?: unknown] }>()
const router = useRouter()
const cluster = useCluster()
const inv = useInventory()
const cpuModels = useCpuModels()
const uid = useId()
const { touch, leave } = useDiscard('this import', () => emit('close'))

// --- connecting -------------------------------------------------------------------

interface HostKey { host: string; address: string; port: number; algorithm: string; fingerprint: string }
interface PveVm { vmid: number; name: string | null; node: string; status: string; template: boolean; cpus: number | null; memoryBytes: number | null; diskBytes: number | null; tags: string[]; lock: string | null }
interface Session { session: string; node: string; version: string; host: string }

const KEYS_STORAGE = 'kubevirt-webgui.proxmox.hostKeys'
const LAST_STORAGE = 'kubevirt-webgui.proxmox.last'
function readStorage<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? '') as T | null) ?? fallback
  } catch {
    return fallback
  }
}
function writeStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode: nothing remembered */
  }
}

const last = readStorage<{ host?: string; port?: number; user?: string; method?: 'password' | 'key' }>(LAST_STORAGE, {})
const login = reactive({ host: last.host ?? '', port: last.port ?? 22, user: last.user ?? 'root', method: last.method ?? 'password', password: '', privateKey: '', passphrase: '' })
const serverStatus = ref<{ enabled: boolean; allowedHosts: string[] } | null>(null)
const hostKey = ref<HostKey | null>(null)
/** The key this host presented the last time it was trusted. */
const knownKey = computed(() => readStorage<Record<string, string>>(KEYS_STORAGE, {})[`${hostKey.value!.host}:${hostKey.value!.port}`])
const keyChanged = computed(() => !!knownKey.value && knownKey.value !== hostKey.value!.fingerprint)
const session = ref<Session | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)

gateway.call<{ enabled: boolean; allowedHosts: string[] }>('proxmox.status').then((s) => (serverStatus.value = s)).catch((e) => (error.value = errorMessage(e)))
const allowed = computed(() => serverStatus.value?.allowedHosts ?? [])
const hostSuggestions = computed(() => allowed.value.filter((h) => h !== '*' && !h.includes('/')))

/** Moves on when an answer that is still to come is no longer wanted. */
let asked = 0
const keyCard = ref<HTMLElement | null>(null)
const checkButton = ref<HTMLElement | null>(null)

// A host key belongs to the host it was read from.
watch(() => [login.host, login.port], () => {
  asked++
  hostKey.value = null
  busy.value = false
}, { flush: 'sync' })

async function checkHost() {
  const ticket = ++asked
  error.value = null
  busy.value = true
  try {
    const found = await gateway.call<HostKey>('proxmox.hostKey', { host: login.host, port: login.port })
    if (ticket !== asked) return
    hostKey.value = found
    await nextTick()
    keyCard.value!.focus()
  } catch (e) {
    if (ticket === asked) error.value = errorMessage(e)
  } finally {
    if (ticket === asked) busy.value = false
  }
}
async function rejectKey() {
  hostKey.value = null
  await nextTick()
  checkButton.value!.focus()
}

let gone = false
const release = (id: string) => gateway.call('proxmox.disconnect', { session: id }).catch(() => {})
/** The host the chosen VM is on. */
let chosenHost = ''

async function connect() {
  const key = hostKey.value!
  const { host, port, user, method } = login
  error.value = null
  busy.value = true
  try {
    const opened = await gateway.call<Session>('proxmox.connect', {
      host,
      port,
      user,
      fingerprint: key.fingerprint,
      ...(method === 'password' ? { password: login.password } : { privateKey: login.privateKey, passphrase: login.passphrase || undefined }),
    }, { timeout: 60_000 })
    // The wizard was closed meanwhile: nobody else will end this session.
    if (gone) return void release(opened.session)
    session.value = opened
    writeStorage(KEYS_STORAGE, { ...readStorage<Record<string, string>>(KEYS_STORAGE, {}), [`${key.host}:${key.port}`]: key.fingerprint })
    writeStorage(LAST_STORAGE, { host, port, user, method })
    Object.assign(login, { password: '', privateKey: '', passphrase: '' })
    if (chosenHost !== host) {
      detail.value = null
      model.value = null
      chosenHost = host
    }
    step.value = 'vm'
    await loadVms()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

/** Back to signing in. What was chosen is kept, for signing in to the same host again. */
function signOut(why: string | null) {
  session.value = null
  hostKey.value = null
  vms.value = []
  vmsError.value = null
  error.value = why
  step.value = 'connect'
}
function disconnect() {
  release(session.value!.session)
  signOut(null)
}
/** True when it was the session that ended, which takes the person back to signing in. */
function sessionEnded(e: unknown): boolean {
  if ((e as { code?: string }).code !== 'ProxmoxSessionExpired') return false
  signOut('The Proxmox session has ended. Connect again to go on; what you chose is still here.')
  return true
}

onBeforeUnmount(() => {
  gone = true
  // An import already started keeps its own copy of the credentials.
  if (session.value) release(session.value.session)
})

// --- choosing a VM ------------------------------------------------------------------

const vms = ref<PveVm[]>([])
const vmsError = ref<{ message: string } | null>(null)
const filter = ref('')
const loadingVms = ref(false)
async function loadVms() {
  loadingVms.value = true
  try {
    const result = await gateway.call<{ vms: PveVm[] }>('proxmox.vms', { session: session.value!.session }, { timeout: 60_000 })
    vms.value = result.vms.sort((a, b) => a.vmid - b.vmid)
    vmsError.value = null
  } catch (e) {
    if (!sessionEnded(e)) vmsError.value = { message: errorMessage(e) }
  } finally {
    loadingVms.value = false
  }
}
const shownVms = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return vms.value.filter((v) => !q || `${v.vmid} ${v.name ?? ''} ${v.node} ${v.tags.join(' ')}`.toLowerCase().includes(q))
})
const whyNot = (v: PveVm) => (v.status === 'running' ? 'running; shut it down on Proxmox first' : v.status !== 'stopped' ? `node ${v.status}` : v.lock ? `locked (${v.lock})` : null)

const detail = ref<PveVmDetail | null>(null)
const model = ref<ImportModel | null>(null)
/** The NICs whose network the person chose. */
const chosenNics = new Set<string>()
/** The VM being read, and which click that was for. */
const reading = ref<number | null>(null)
let clicks = 0

const defaultNamespace = () => (inv.reachableNamespaces.includes('default') ? 'default' : (inv.reachableNamespaces[0] ?? 'default'))
const defaultCpuModel = () => (cpuModels.mixed.value && cpuModels.common.value.length ? cpuModels.common.value[0] : 'host-model')

async function choose(v: PveVm) {
  if (whyNot(v)) return
  const click = ++clicks
  error.value = null
  reading.value = v.vmid
  try {
    const found = await gateway.call<PveVmDetail>('proxmox.vm', { session: session.value!.session, node: v.node, vmid: v.vmid }, { timeout: 60_000 })
    if (click !== clicks) return
    // The same VM, unchanged on Proxmox: what was filled in for it still fits.
    if (detail.value?.vmid !== found.vmid || detail.value.config.digest !== found.config.digest) {
      chosenNics.clear()
      model.value = initialModel(found, { namespace: model.value?.namespace ?? defaultNamespace(), cpuModel: defaultCpuModel(), nads: nadNames.value })
    }
    detail.value = found
    touch()
    step.value = 'settings'
  } catch (e) {
    if (click === clicks && !sessionEnded(e)) error.value = errorMessage(e)
  } finally {
    if (click === clicks) reading.value = null
  }
}

const nadVersion = computed(() => cluster.versionFor('k8s.cni.cncf.io', 'network-attachment-definitions'))
const nads = useWatch(() => (nadVersion.value && model.value && isDnsLabel(model.value.namespace) ? { apiVersion: nadVersion.value, resource: 'network-attachment-definitions', namespace: model.value.namespace } : null))
const nadNames = computed(() => nads.items.value.map((n) => n.metadata.name).sort())

// A network belongs to its namespace: a NIC on one that is not there is left
// out. A further NIC nobody chose for gets the first network there is.
watch([nadNames, nads.synced], ([names, synced]) => {
  if (!synced) return
  model.value?.nics.forEach((n, i) => {
    if (n.attach.startsWith('multus:') && !names.includes(n.attach.slice('multus:'.length))) n.attach = 'none'
    if (i > 0 && n.attach === 'none' && names.length && !chosenNics.has(n.key)) n.attach = `multus:${names[0]}`
  })
})
function attach(key: string, to: NicAttach) {
  chosenNics.add(key)
  model.value!.nics.find((n) => n.key === key)!.attach = to
}
watch(() => model.value?.firmware, (firmware) => {
  if (firmware === 'bios') model.value!.secureBoot = false
})

// --- steps -----------------------------------------------------------------------------

const steps = [
  { id: 'connect', title: 'Connect', icon: faPlug },
  { id: 'vm', title: 'Virtual machine', icon: faListUl },
  { id: 'settings', title: 'Settings', icon: faSliders },
  { id: 'disks', title: 'Disks', icon: faHardDrive },
  { id: 'network', title: 'Network', icon: faNetworkWired },
  { id: 'confirm', title: 'Confirm', icon: faClipboardCheck },
] as const
type StepId = (typeof steps)[number]['id']
const locked = computed<StepId[]>(() => (!session.value ? ['vm', 'settings', 'disks', 'network', 'confirm'] : !model.value ? ['settings', 'disks', 'network', 'confirm'] : []))

const issues = computed<Problems<StepId>>(() => {
  if (!detail.value || !model.value) return {}
  const m = model.value
  const found = mappingProblems(detail.value, m)
  const cpuTrouble = cpuModels.unrunnable(m.cpuModel)
  if (cpuTrouble) found.settings.cpu = { text: cpuTrouble }
  const here = (o: { metadata: { namespace?: string; name: string } }) => (o.metadata.namespace === m.namespace ? o.metadata.name : null)
  const disk = m.disks.filter((d) => d.include).map((d) => dataVolumeName(m, d)).find((name) => inv.pvcs.some((p) => here(p) === name))
  if (inv.vms.some((v) => here(v) === m.name)) found.settings.name = { text: `A VM named ${m.name} already exists in ${m.namespace}` }
  else if (disk) found.settings.name = { text: `A disk named ${disk} already exists in ${m.namespace}. Choose another name, or remove that disk first` }
  return found
})
const { step, invalid, marked, texts, errorAt, goToProblem } = useSteps<StepId>(steps.map((s) => s.id), () => issues.value)
const notes = computed(() => warnings(detail.value!, model.value!))
const built = computed(() => (detail.value && model.value ? buildImport(detail.value, model.value) : null))
const yaml = computed(() => toYaml(built.value!.vm))
const copyBytes = computed(() => built.value!.disks.reduce((sum, d) => sum + pveDisk(d.key).sizeBytes!, 0))
/** What Proxmox keeps beside the disks, and KubeVirt makes anew. */
const leftBehind = computed(() => [detail.value!.config.efiDisk ? 'EFI variables disk' : '', detail.value!.config.tpm ? 'TPM state' : ''].filter(Boolean))

const pveDisk = (key: string) => detail.value!.config.disks.find((d) => d.key === key)!
const pveNic = (key: string) => detail.value!.config.nics.find((n) => n.key === key)!

// --- import ------------------------------------------------------------------------------

const importing = ref(false)
const checking = ref(false)
const validation = ref<{ ok: boolean; message: string } | null>(null)
// What was checked is no longer what would be created.
watch(built, () => (validation.value = null))

async function dryRun() {
  const { namespace } = model.value!
  await k8s.create({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace }, built.value!.vm, { dryRun: true })
}
async function validate() {
  const { namespace } = model.value!
  validation.value = null
  if (isNewNamespace(namespace)) {
    validation.value = { ok: true, message: `The namespace ${namespace} does not exist yet; it is created when you import, and the API server checks the VM then.` }
    return
  }
  checking.value = true
  try {
    await dryRun()
    validation.value = { ok: true, message: 'The API server accepts this virtual machine.' }
  } catch (e) {
    validation.value = { ok: false, message: errorMessage(e) }
  } finally {
    checking.value = false
  }
}

async function submit() {
  if (importing.value || goToProblem()) return
  const { name, namespace, start } = model.value!
  const { node, vmid, config } = detail.value!
  importing.value = true
  validation.value = null
  try {
    await ensureNamespace(namespace)
    await dryRun()
    const result = await gateway.call<{ task: string }>('proxmox.import', {
      session: session.value!.session, node, vmid, digest: config.digest, vm: built.value!.vm, disks: built.value!.disks, start,
    })
    openTaskLog(result.task)
    emit('close', result)
    router.push(routeTo({ kind: 'vm', name, namespace }))
  } catch (e) {
    if (!sessionEnded(e)) validation.value = { ok: false, message: errorMessage(e) }
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <WizardFrame v-model="step" title="Import: Proxmox VE virtual machine" :icon="faFileImport" :steps="steps" :marked="marked" :locked="locked" :busy="importing" data-proxmox-import @leave="leave" @input="touch" @change="touch">
    <Notice v-if="error" kind="error" class="mb-3 max-w-3xl">{{ error }}</Notice>

    <!-- Connect -->
    <div v-if="step === 'connect'" class="max-w-2xl space-y-3">
      <Notice v-if="serverStatus && !serverStatus.enabled" kind="warning" title="Importing from Proxmox is not enabled">
        The server only connects to Proxmox hosts an administrator allows. Set <span class="mono">PROXMOX_ALLOWED_HOSTS</span> on the server: host names, addresses or CIDR ranges, for example <span class="mono">192.0.2.0/24</span>.
      </Notice>
      <p class="text-fg-muted">
        The server signs in to a Proxmox VE node over SSH, reads the VM's configuration and streams its disks into the cluster. Credentials stay in the server's memory for this wizard and the import only; nothing on Proxmox is changed.
      </p>
      <template v-if="!session">
        <FormRow v-slot="field" label="Host" required :hint="allowed.length ? `Allowed: ${allowed.join(', ')}` : null">
          <input v-bind="field" v-model.trim="login.host" class="input mono" list="kve-pve-hosts" placeholder="pve1.example.com or 192.0.2.10" spellcheck="false" />
          <datalist id="kve-pve-hosts"><option v-for="h in hostSuggestions" :key="h" :value="h" /></datalist>
        </FormRow>
        <FormRow v-slot="field" label="SSH port"><input v-bind="field" v-model.number="login.port" type="number" min="1" max="65535" class="input w-28" /></FormRow>
        <FormRow v-slot="field" label="User" hint="root, or a user allowed to run pvesh and pvesm."><input v-bind="field" v-model.trim="login.user" class="input w-48" spellcheck="false" /></FormRow>
        <FormRow group label="Sign in with">
          <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1.5">
            <label class="flex min-h-6 items-center gap-2"><input v-model="login.method" type="radio" :name="`${uid}-method`" value="password" class="accent-[var(--accent)]" /> Password</label>
            <label class="flex min-h-6 items-center gap-2"><input v-model="login.method" type="radio" :name="`${uid}-method`" value="key" class="accent-[var(--accent)]" /> SSH private key</label>
          </div>
        </FormRow>
        <FormRow v-if="login.method === 'password'" v-slot="field" label="Password" required>
          <input v-bind="field" v-model="login.password" type="password" class="input" autocomplete="off" />
        </FormRow>
        <template v-else>
          <FormRow v-slot="field" label="Private key" required hint="OpenSSH or PEM format. Sent to the server for this session only.">
            <textarea v-bind="field" v-model="login.privateKey" class="input mono h-32 resize-y text-[11px]" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" spellcheck="false" autocomplete="off" />
          </FormRow>
          <FormRow v-slot="field" label="Passphrase"><input v-bind="field" v-model="login.passphrase" type="password" class="input" autocomplete="off" placeholder="if the key has one" /></FormRow>
        </template>

        <div v-if="!hostKey" class="flex gap-2 pt-1">
          <button ref="checkButton" type="button" class="btn btn-primary" :disabled="busy || !login.host || !login.port || serverStatus?.enabled === false" @click="checkHost"><Fa :icon="faShieldHalved" /> Check host key</button>
        </div>
        <div v-else ref="keyCard" role="group" tabindex="-1" :aria-label="`Host key of ${hostKey.host}`" class="card space-y-2 p-3" data-host-key>
          <div class="flex items-center gap-2 font-medium break-all"><Fa :icon="faKey" class="text-fg-muted" /> {{ hostKey.host }} ({{ hostKey.address }}:{{ hostKey.port }}) presents this host key</div>
          <div class="mono break-all text-[12px]">{{ hostKey.algorithm }} {{ hostKey.fingerprint }}</div>
          <Notice v-if="keyChanged" kind="error" title="The host key has changed">
            Last time this host presented {{ knownKey }}. If the host was not reinstalled, someone may be intercepting the connection. Do not continue.
          </Notice>
          <p v-else-if="knownKey" class="text-xs text-ok">Matches the key you accepted before.</p>
          <p v-else class="text-xs text-fg-muted">Compare it with the host's own: <span class="mono">ssh-keygen -lf /etc/ssh/ssh_host_{{ hostKey.algorithm.includes('ed25519') ? 'ed25519' : hostKey.algorithm.includes('ecdsa') ? 'ecdsa' : 'rsa' }}_key.pub</span></p>
          <div class="flex gap-2">
            <button type="button" class="btn btn-primary" :class="keyChanged ? 'btn-danger' : ''" :disabled="busy || (login.method === 'password' ? !login.password : !login.privateKey.trim())" @click="connect">
              <Fa :icon="faPlug" /> {{ keyChanged ? 'Trust the new key and connect' : 'Trust and connect' }}
            </button>
            <button type="button" class="btn" :disabled="busy" @click="rejectKey">Not this key</button>
          </div>
        </div>
      </template>
      <Notice v-else kind="info" title="Connected">
        <p>{{ session.host }}, node {{ session.node }}, {{ session.version }}</p>
        <button type="button" class="btn btn-sm mt-2" @click="disconnect"><Fa :icon="faRightFromBracket" /> Disconnect</button>
      </Notice>
    </div>

    <!-- Virtual machine -->
    <div v-else-if="step === 'vm'" class="space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <input v-model="filter" type="search" class="input max-w-xs" placeholder="Filter by id, name, node or tag" aria-label="Filter by id, name, node or tag" />
        <button type="button" class="btn" :disabled="loadingVms" @click="loadVms"><Fa :icon="faRotate" :spin="loadingVms" /> Refresh</button>
        <span class="text-xs text-fg-muted sm:ml-auto">Only stopped VMs can be imported: a running VM's disks change while they are read.</span>
      </div>
      <LoadError v-if="vmsError" what="the virtual machines" :error="vmsError" @retry="loadVms" />
      <ScrollArea v-else label="Virtual machines on Proxmox">
        <table class="table-dense">
          <thead>
            <tr>
              <th class="w-20">ID</th>
              <th>Name</th>
              <th class="w-40">Node</th>
              <th class="w-44">Status</th>
              <th class="w-16 text-right">vCPU</th>
              <th class="w-24 text-right">Memory</th>
              <th class="w-24 text-right">Disk</th>
              <th>Tags</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="v in shownVms"
              :key="`${v.node}/${v.vmid}`"
              :data-vmid="v.vmid"
              :class="[whyNot(v) ? 'text-fg-muted' : 'cursor-pointer', detail?.vmid === v.vmid ? 'bg-selection' : '']"
              :title="whyNot(v) ?? 'Import this VM'"
              @click="choose(v)"
            >
              <td class="tabular-nums">{{ v.vmid }}</td>
              <td>
                <!-- The row answers the click; the button is for the keyboard. -->
                <button type="button" class="min-h-6 text-left" :class="whyNot(v) ? '' : 'text-accent hover:underline'" :disabled="!!whyNot(v)">{{ v.name ?? `VM ${v.vmid}` }}</button> <span v-if="v.template" class="chip ml-1">template</span></td>
              <td>{{ v.node }}</td>
              <td :class="v.status === 'running' ? 'text-ok' : 'text-fg-muted'">{{ whyNot(v) ?? v.status }}</td>
              <td class="text-right tabular-nums">{{ v.cpus ?? '' }}</td>
              <td class="text-right tabular-nums">{{ v.memoryBytes ? bytes(v.memoryBytes, 0) : '' }}</td>
              <td class="text-right tabular-nums">{{ v.diskBytes ? bytes(v.diskBytes, 0) : '' }}</td>
              <td><span v-for="t in v.tags" :key="t" class="chip mr-1">{{ t }}</span></td>
            </tr>
            <tr v-if="!shownVms.length">
              <td colspan="8" class="h-14 text-center text-fg-subtle">{{ loadingVms ? 'Loading…' : filter ? 'No virtual machine matches the filter' : 'No virtual machines' }}</td>
            </tr>
          </tbody>
        </table>
      </ScrollArea>
      <p role="status" class="text-fg-muted">{{ reading === null ? '' : `Reading the configuration of VM ${reading}…` }}</p>
    </div>

    <!-- Settings -->
    <div v-else-if="step === 'settings' && model && detail" class="max-w-2xl space-y-3">
      <Notice kind="info">Importing VM {{ detail.vmid }} ({{ detail.config.name }}) from {{ detail.node }}: {{ detail.config.ostype ?? 'unknown OS' }}, {{ detail.config.bios === 'ovmf' ? 'UEFI' : 'BIOS' }}, {{ detail.config.machine }}.</Notice>
      <FormRow v-slot="field" label="Namespace" required :error="model.namespace ? null : errorAt('namespace')"><NamespaceSelect v-bind="field" v-model="model.namespace" /></FormRow>
      <FormRow v-slot="field" label="Name" required :error="errorAt('name')"><input v-bind="field" v-model.trim="model.name" class="input" spellcheck="false" /></FormRow>
      <FormRow v-slot="field" label="Description"><textarea v-bind="field" v-model="model.description" class="input h-16 resize-y" /></FormRow>
      <FormRow v-slot="field" label="Sockets" :error="errorAt('sockets')"><input v-bind="field" v-model.number="model.sockets" type="number" min="1" class="input w-28" /></FormRow>
      <FormRow v-slot="field" label="Cores" :error="errorAt('cores')"><input v-bind="field" v-model.number="model.cores" type="number" min="1" class="input w-28" /></FormRow>
      <FormRow v-slot="field" label="CPU type" :error="errorAt('cpu')" :hint="`Proxmox: ${detail.config.cpuType}${detail.config.cpuFlags ? ` (${detail.config.cpuFlags})` : ''}. A model every node supports keeps the VM live-migratable.`">
        <input v-bind="field" v-model.trim="model.cpuModel" class="input" list="kve-import-cpu-models" />
        <datalist id="kve-import-cpu-models">
          <option value="host-model" />
          <option value="host-passthrough" />
          <option v-for="c in cpuModels.common.value.slice(0, 12)" :key="c" :value="c" />
        </datalist>
      </FormRow>
      <FormRow v-slot="field" label="Memory (MiB)" :error="errorAt('memory')" :hint="bytes(model.memoryMib * 1024 * 1024)"><input v-bind="field" v-model.number="model.memoryMib" type="number" min="128" step="256" class="input w-40" /></FormRow>
      <FormRow v-slot="field" label="Firmware">
        <select v-bind="field" v-model="model.firmware" class="input w-56">
          <option value="bios">SeaBIOS</option>
          <option value="uefi">OVMF (UEFI)</option>
        </select>
      </FormRow>
      <FormRow group label="Secure Boot"><label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.secureBoot" type="checkbox" :disabled="model.firmware !== 'uefi'" class="accent-[var(--accent)]" /> Enable (Proxmox had pre-enrolled keys: {{ detail.config.secureBoot ? 'yes' : 'no' }})</label></FormRow>
      <FormRow group label="TPM"><label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.tpm" type="checkbox" class="accent-[var(--accent)]" /> Emulated TPM 2.0 (starts empty)</label></FormRow>
      <FormRow group label="Windows"><label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.windows" type="checkbox" class="accent-[var(--accent)]" /> Hyper-V enlightenments and a Windows clock</label></FormRow>
      <FormRow group label="Identity" :hint="detail.config.smbios.uuid ? `SMBIOS UUID ${detail.config.smbios.uuid}` : 'Proxmox set no SMBIOS UUID'">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.keepUuid" type="checkbox" :disabled="!detail.config.smbios.uuid" class="accent-[var(--accent)]" /> Keep the UUID (licences and cloud-init instance ids follow it)</label>
      </FormRow>
      <FormRow group label="Display"><label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.graphics" type="checkbox" class="accent-[var(--accent)]" /> VGA display (Proxmox: {{ detail.config.vga ?? 'default' }})</label></FormRow>
      <FormRow group label="Tablet pointer"><label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.tablet" type="checkbox" class="accent-[var(--accent)]" /> USB tablet input</label></FormRow>
      <FormRow v-if="detail.config.usb.length" group label="USB" :hint="`Proxmox passes through ${detail.config.usb.map((u) => u.host).join(', ')}`">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.clientPassthrough" type="checkbox" class="accent-[var(--accent)]" /> Allow USB passthrough, to attach the device after import</label>
      </FormRow>
    </div>

    <!-- Disks -->
    <div v-else-if="step === 'disks' && model && detail" class="space-y-3">
      <div v-for="d in model.disks" :key="d.key" class="card p-3" role="group" :aria-label="d.key" :data-disk="d.key">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <label class="flex min-h-6 items-center gap-2 font-semibold">
            <input v-model="d.include" type="checkbox" :aria-invalid="errorAt(d.key) ? true : undefined" :aria-describedby="errorAt(d.key) ? `${uid}-${d.key}` : undefined" :disabled="!pveDisk(d.key).importable" class="accent-[var(--accent)]" />
            {{ d.key }}
          </label>
          <span class="mono text-xs text-fg-muted">{{ pveDisk(d.key).volid ?? '' }}</span>
          <span class="text-xs text-fg-muted">{{ pveDisk(d.key).media === 'cdrom' ? 'CD/DVD' : 'disk' }}{{ pveDisk(d.key).sizeBytes ? ` · ${bytes(pveDisk(d.key).sizeBytes!)}` : '' }}</span>
          <span v-if="detail.config.bootOrder.includes(d.key)" class="chip">boot #{{ detail.config.bootOrder.indexOf(d.key) + 1 }}</span>
          <span v-if="pveDisk(d.key).note" class="text-xs text-fg-subtle">{{ pveDisk(d.key).note }}</span>
        </div>
        <p v-if="errorAt(d.key)" :id="`${uid}-${d.key}`" class="mb-2 text-xs text-bad">{{ errorAt(d.key) }}</p>
        <div v-if="d.include" class="grid gap-3 lg:grid-cols-2">
          <FormRow v-slot="field" label="Bus" :hint="`Proxmox: ${pveDisk(d.key).bus}`">
            <select v-bind="field" v-model="d.bus" class="input" :disabled="pveDisk(d.key).media === 'cdrom'">
              <option value="virtio">VirtIO Block</option>
              <option value="scsi">SCSI (virtio-scsi)</option>
              <option value="sata">SATA</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Storage"><StorageClassSelect v-bind="field" v-model="d.storageClass" /></FormRow>
          <FormRow v-slot="field" label="Volume mode">
            <select v-bind="field" v-model="d.volumeMode" class="input">
              <option :value="null">storage profile default</option>
              <option value="Block">Block</option>
              <option value="Filesystem">Filesystem</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Access mode" hint="ReadWriteMany enables live migration.">
            <select v-bind="field" v-model="d.accessMode" class="input">
              <option :value="null">storage profile default</option>
              <option value="ReadWriteMany">ReadWriteMany</option>
              <option value="ReadWriteOnce">ReadWriteOnce</option>
            </select>
          </FormRow>
        </div>
      </div>
      <Notice v-if="!model.disks.length" kind="info">This VM has no disks.</Notice>
      <Notice v-if="leftBehind.length" kind="info">Not copied: the {{ leftBehind.join(' and the ') }}. KubeVirt keeps its own.</Notice>
    </div>

    <!-- Network -->
    <div v-else-if="step === 'network' && model && detail" class="space-y-3">
      <div v-for="n in model.nics" :key="n.key" class="card p-3" role="group" :aria-label="n.key" :data-nic="n.key">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <span class="font-semibold">{{ n.key }}</span>
          <span class="text-xs text-fg-muted">{{ pveNic(n.key).model }} · {{ pveNic(n.key).mac ?? 'no MAC' }} · {{ pveNic(n.key).bridge ?? 'no bridge' }}{{ pveNic(n.key).vlan ? ` · VLAN ${pveNic(n.key).vlan}` : '' }}</span>
        </div>
        <div class="grid gap-3 lg:grid-cols-2">
          <FormRow v-slot="field" label="Connect to" :error="errorAt(n.key)">
            <select v-bind="field" :value="n.attach" class="input" @change="attach(n.key, ($event.target as HTMLSelectElement).value as NicAttach)">
              <option value="masquerade">Pod network, masquerade (NAT)</option>
              <option value="bridge">Pod network, bridge</option>
              <option v-for="name in nadNames" :key="name" :value="`multus:${name}`">Multus network {{ name }}</option>
              <option value="none">Leave out</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Model">
            <select v-bind="field" v-model="n.model" class="input" :disabled="n.attach === 'none'">
              <option v-for="m in KUBEVIRT_NIC_MODELS" :key="m" :value="m">{{ m }}</option>
            </select>
          </FormRow>
          <FormRow group label="MAC address">
            <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="n.keepMac" type="checkbox" :disabled="!pveNic(n.key).mac || n.attach === 'none'" class="accent-[var(--accent)]" /> {{ pveNic(n.key).mac ? `Keep ${pveNic(n.key).mac}` : 'Proxmox gave it none' }}</label>
          </FormRow>
        </div>
      </div>
      <Notice v-if="!model.nics.length" kind="info">This VM has no network devices.</Notice>
      <Notice v-if="!nadNames.length && model.nics.length > 1" kind="info">Only one NIC can use the pod network. Networks on other LANs or VLANs need a Multus NetworkAttachmentDefinition in {{ model.namespace }}.</Notice>
    </div>

    <!-- Confirm -->
    <div v-else-if="step === 'confirm' && model && detail && built" class="grid h-full min-h-[420px] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div class="space-y-3">
        <Notice v-if="invalid.length" kind="error" title="Some steps need attention">
          <div v-for="id in invalid" :key="id">
            <button type="button" class="text-fg underline" @click="step = id">{{ steps.find((s) => s.id === id)?.title }}</button>: {{ texts(id).join('. ') }}
          </div>
        </Notice>
        <ScrollArea label="Summary">
          <table class="table-dense">
            <tbody>
              <tr><td class="w-32 text-fg-muted">Source</td><td class="break-words whitespace-normal">VM {{ detail.vmid }} {{ detail.config.name }} on {{ detail.node }} ({{ session!.host }})</td></tr>
              <tr><td class="text-fg-muted">Target</td><td class="break-words whitespace-normal">{{ model.namespace }}/{{ model.name }}</td></tr>
              <tr><td class="text-fg-muted">Hardware</td><td class="break-words whitespace-normal">{{ model.sockets * model.cores }} vCPU ({{ model.cpuModel || 'default model' }}), {{ bytes(model.memoryMib * 1024 * 1024) }}, {{ model.firmware === 'uefi' ? `UEFI${model.secureBoot ? ' + Secure Boot' : ''}` : 'BIOS' }}{{ model.tpm ? ', TPM' : '' }}</td></tr>
              <tr><td class="text-fg-muted">Disks to copy</td><td class="break-words whitespace-normal">{{ built.disks.map((d) => d.key).join(', ') || 'none' }}{{ built.disks.length ? `, ${bytes(copyBytes)}` : '' }}</td></tr>
              <tr><td class="text-fg-muted">Network</td><td class="break-words whitespace-normal">{{ model.nics.filter((n) => n.attach !== 'none').map((n) => `${n.key} → ${n.attach.replace('multus:', 'Multus ')}`).join(', ') || 'none' }}</td></tr>
            </tbody>
          </table>
        </ScrollArea>
        <Notice v-if="notes.length" kind="warning" title="Differences from Proxmox">
          <ul class="list-disc space-y-0.5 pl-4"><li v-for="n in notes" :key="n">{{ n }}</li></ul>
        </Notice>
        <Notice v-if="detail.config.notImported.length" kind="info" title="Not imported">
          <ul class="list-disc space-y-0.5 pl-4"><li v-for="n in detail.config.notImported" :key="n">{{ n }}</li></ul>
        </Notice>
        <label class="flex min-h-6 items-center gap-2"><input v-model="model.start" type="checkbox" class="accent-[var(--accent)]" /> Start the VM once its disks are in</label>
        <p class="text-xs text-fg-muted">
          <Fa :icon="faTriangleExclamation" class="text-warn" /> Keep the Proxmox VM stopped until you are done: both copies share its MAC address{{ model.keepUuid ? ' and UUID' : '' }}.
        </p>
        <div class="flex items-center gap-2">
          <button type="button" class="btn" :disabled="checking || importing || !!invalid.length" @click="validate">Validate (dry run)</button>
        </div>
        <Notice v-if="validation" :kind="validation.ok ? 'info' : 'error'">{{ validation.message }}</Notice>
      </div>
      <div class="flex min-h-[360px] flex-col">
        <div class="mb-1 text-xs text-fg-muted">What will be created</div>
        <div class="min-h-0 flex-1"><YamlEditor label="YAML of the virtual machine" :model-value="yaml" readonly /></div>
      </div>
    </div>

    <template #status>
      <span class="flex items-center gap-1.5 text-xs text-fg-subtle"><Fa :icon="faServer" /> {{ session ? `${session.host} · ${session.node}` : 'not connected' }}</span>
    </template>
    <template #finish>
      <button type="button" class="btn btn-primary" :disabled="importing || !!invalid.length" @click="submit"><Fa :icon="faFileImport" /> Import</button>
    </template>
  </WizardFrame>
</template>
