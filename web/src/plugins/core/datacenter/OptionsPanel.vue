<script setup lang="ts">
/** Datacenter options: the KubeVirt CR's configuration, and CDI's. */
import { computed, nextTick, onScopeDispose, reactive, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { faFloppyDisk, faRotateLeft, faFileCode, faPlus, faXmark, faGears, faFileImport, faCodeBranch } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { confirm, openDialog, toast } from '@/services/dialogs'
import Field from '@/components/ui/Field.vue'
import Notice from '@/components/ui/Notice.vue'
import ConditionsTable from '@/components/common/ConditionsTable.vue'
import { useClusterWatch, useScopedWatch } from './helpers'
import LoadState from './LoadState.vue'
import YamlDialog from './YamlDialog.vue'

defineProps<{ ctx: ObjectContext }>()
const cluster = useCluster()

const served = computed(() => cluster.has('kubevirt.io/v1/kubevirts'))
const kubevirts = useScopedWatch(() => (served.value ? 'kubevirt.io/v1' : null), 'kubevirt.io', 'kubevirts')
const kv = computed<KObject | null>(() => kubevirts.items.value[0] ?? null)

const cdiVersion = computed(() => cluster.versionFor('cdi.kubevirt.io', 'cdiconfigs'))
const cdiConfigs = useClusterWatch(() => cdiVersion.value, 'cdi.kubevirt.io', 'cdiconfigs')
const cdiConfig = computed(() => cdiConfigs.items.value[0] ?? null)
const cdis = useClusterWatch(() => cluster.versionFor('cdi.kubevirt.io', 'cdis'), 'cdi.kubevirt.io', 'cdis')
const cdi = computed(() => cdis.items.value[0] ?? null)
const podResources = computed(() => {
  const resources = cdiConfig.value?.status?.defaultPodResourceRequirements
  const text = (r?: { cpu?: string; memory?: string }) => `${r?.cpu ?? '—'}/${r?.memory ?? '—'}`
  return resources ? `requests ${text(resources.requests)}, limits ${text(resources.limits)}` : '—'
})

const GATES: Array<{ name: string; hint: string }> = [
  { name: 'Snapshot', hint: 'VirtualMachineSnapshot and restore' },
  { name: 'VMExport', hint: 'Export VM disks over HTTP' },
  { name: 'HotplugVolumes', hint: 'Attach disks to running VMs' },
  { name: 'DeclarativeHotplugVolumes', hint: 'Hotplug by editing the VM spec' },
  { name: 'ExpandDisks', hint: 'Grow disks when their PVC grows' },
  { name: 'VMLiveUpdateFeatures', hint: 'CPU/memory hotplug via LiveUpdate rollout' },
  { name: 'VMPersistentState', hint: 'Persistent TPM and EFI variables' },
  { name: 'CPUManager', hint: 'Dedicated CPU placement' },
  { name: 'NUMA', hint: 'Guest NUMA topology passthrough' },
  { name: 'AlignCPUs', hint: 'Align emulator threads with vCPUs' },
  { name: 'GPU', hint: 'GPU passthrough (device plugins)' },
  { name: 'HostDevices', hint: 'PCI and mediated device passthrough' },
  { name: 'GPUsWithDRA', hint: 'GPUs via Dynamic Resource Allocation' },
  { name: 'HostDevicesWithDRA', hint: 'Host devices via DRA' },
  { name: 'DisableMDEVConfiguration', hint: 'Do not manage mediated devices' },
  { name: 'Sidecar', hint: 'Hook sidecars in virt-launcher' },
  { name: 'DownwardMetrics', hint: 'Expose host metrics to guests' },
  { name: 'HostDisk', hint: 'Disks backed by host paths' },
  { name: 'PersistentReservation', hint: 'SCSI persistent reservations' },
  { name: 'VSOCK', hint: 'virtio-vsock devices' },
  { name: 'WorkloadEncryptionSEV', hint: 'AMD SEV confidential VMs' },
  { name: 'SecureExecution', hint: 'IBM Secure Execution' },
  { name: 'KubevirtSeccompProfile', hint: 'Custom seccomp profile' },
  { name: 'Root', hint: 'Run virt-launcher as root' },
  { name: 'MultiArchitecture', hint: 'Mixed-architecture clusters' },
  { name: 'AutoResourceLimitsGate', hint: 'Automatic limits from namespace quotas' },
  { name: 'DecentralizedLiveMigration', hint: 'Cross-cluster live migration' },
  { name: 'ImageVolume', hint: 'Container disks as image volumes' },
  { name: 'VideoConfig', hint: 'Choose the video device type' },
  { name: 'PanicDevices', hint: 'Guest panic notifier devices' },
  { name: 'PasstIPStackMigration', hint: 'Migrate passt network state' },
  { name: 'ObjectGraph', hint: 'The objectgraph subresource' },
  { name: 'IncrementalBackup', hint: 'Changed-block-tracking backups' },
  { name: 'VirtIOFSStorageVolumes', hint: 'Share PVCs with virtiofs' },
  { name: 'VirtIOFSConfigVolumes', hint: 'Share config maps/secrets with virtiofs' },
  { name: 'ClusterProfiler', hint: 'Profiling endpoints' },
]

interface Form {
  featureGates: string[]
  parallelMigrationsPerCluster: string
  parallelOutboundMigrationsPerNode: string
  bandwidthPerMigration: string
  completionTimeoutPerGiB: string
  progressTimeout: string
  allowPostCopy: '' | 'true' | 'false'
  allowAutoConverge: '' | 'true' | 'false'
  migrationNetwork: string
  evictionStrategy: string
  vmRolloutStrategy: string
  machineType: string
  memoryOvercommit: string
  cpuAllocationRatio: string
  vmStateStorageClass: string
  workloadUpdateMethods: string[]
  batchEvictionSize: string
  batchEvictionInterval: string
}

function fromObject(object: KObject | null): Form {
  const c = object?.spec?.configuration ?? {}
  const lm = c.migrations ?? {}
  const dev = c.developerConfiguration ?? {}
  const w = object?.spec?.workloadUpdateStrategy ?? {}
  const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))
  const tri = (v: unknown): '' | 'true' | 'false' => (v === true ? 'true' : v === false ? 'false' : '')
  return {
    featureGates: [...(dev.featureGates ?? [])],
    parallelMigrationsPerCluster: str(lm.parallelMigrationsPerCluster),
    parallelOutboundMigrationsPerNode: str(lm.parallelOutboundMigrationsPerNode),
    bandwidthPerMigration: str(lm.bandwidthPerMigration),
    completionTimeoutPerGiB: str(lm.completionTimeoutPerGiB),
    progressTimeout: str(lm.progressTimeout),
    allowPostCopy: tri(lm.allowPostCopy),
    allowAutoConverge: tri(lm.allowAutoConverge),
    migrationNetwork: str(lm.network),
    evictionStrategy: str(c.evictionStrategy),
    vmRolloutStrategy: str(c.vmRolloutStrategy),
    machineType: str(c.architectureConfiguration?.amd64?.machineType ?? c.machineType),
    memoryOvercommit: str(dev.memoryOvercommit),
    cpuAllocationRatio: str(dev.cpuAllocationRatio),
    vmStateStorageClass: str(c.vmStateStorageClass),
    workloadUpdateMethods: [...(w.workloadUpdateMethods ?? [])],
    batchEvictionSize: str(w.batchEvictionSize),
    batchEvictionInterval: str(w.batchEvictionInterval),
  }
}

const form = reactive<Form>(fromObject(null))
const original = ref<Form>(fromObject(null))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const changed = computed(() => (Object.keys(form) as Array<keyof Form>).filter((key) => !same(form[key], original.value[key])))
const dirty = computed(() => changed.value.length > 0)
const busy = ref(false)
const error = ref<string | null>(null)
const customGate = ref('')

function load(object: KObject | null) {
  original.value = fromObject(object)
  Object.assign(form, fromObject(object))
}
watch(kv, (object) => object && !dirty.value && load(object), { immediate: true })

const staleWhileEditing = computed(() => dirty.value && kv.value && !same(fromObject(kv.value), original.value))
const allowed = computed(() => can({ verb: 'patch', group: 'kubevirt.io', resource: 'kubevirts', namespace: kv.value?.metadata.namespace, name: kv.value?.metadata.name }))
const extraGates = computed(() => form.featureGates.filter((g) => !GATES.some((k) => k.name === g)))

/** Those that were there keep their order, so off and on again is no change. New ones come last. */
function toggle(list: 'featureGates' | 'workloadUpdateMethods', name: string) {
  const wanted = form[list].includes(name) ? form[list].filter((n) => n !== name) : [...form[list], name]
  const before = original.value[list]
  form[list] = [...before.filter((n) => wanted.includes(n)), ...wanted.filter((n) => !before.includes(n))]
}
const gateId = useId()
const gateField = ref<HTMLInputElement | null>(null)
function addCustomGate() {
  const name = customGate.value.trim()
  if (name && !form.featureGates.includes(name)) toggle('featureGates', name)
  customGate.value = ''
}
function removeCustomGate(name: string) {
  toggle('featureGates', name)
  // Its button is gone, and focus with it.
  gateField.value!.focus()
}

const tried = ref(false)
const NUMBERS = ['parallelMigrationsPerCluster', 'parallelOutboundMigrationsPerNode', 'completionTimeoutPerGiB', 'progressTimeout', 'memoryOvercommit', 'cpuAllocationRatio', 'batchEvictionSize'] as const
/** The numbers that are none, once someone tried to save. */
const problems = computed<Partial<Record<keyof Form, string>>>(() => (tried.value ? Object.fromEntries(NUMBERS.filter((key) => !/^\d*$/.test(form[key].trim())).map((key) => [key, 'Use a whole number, 0 or more.'])) : {}))

function reset() {
  load(kv.value)
  error.value = null
  tried.value = false
}

const num = (v: string) => (v.trim() === '' ? null : Number(v))
const text = (v: string) => v.trim() || null
const bool = (v: string) => (v === '' ? null : v === 'true')
const list = (v: string[]) => (v.length ? v : null)

/** Where each field lives under `spec`, and what is written there. Empty is `null`: the field goes, and KubeVirt's default applies. */
const FIELDS: { [K in keyof Form]: [paths: string[], value: (v: Form[K]) => unknown] } = {
  featureGates: [['configuration.developerConfiguration.featureGates'], list],
  parallelMigrationsPerCluster: [['configuration.migrations.parallelMigrationsPerCluster'], num],
  parallelOutboundMigrationsPerNode: [['configuration.migrations.parallelOutboundMigrationsPerNode'], num],
  bandwidthPerMigration: [['configuration.migrations.bandwidthPerMigration'], text],
  completionTimeoutPerGiB: [['configuration.migrations.completionTimeoutPerGiB'], num],
  progressTimeout: [['configuration.migrations.progressTimeout'], num],
  allowPostCopy: [['configuration.migrations.allowPostCopy'], bool],
  allowAutoConverge: [['configuration.migrations.allowAutoConverge'], bool],
  migrationNetwork: [['configuration.migrations.network'], text],
  evictionStrategy: [['configuration.evictionStrategy'], text],
  vmRolloutStrategy: [['configuration.vmRolloutStrategy'], text],
  // The second is where older versions of KubeVirt kept it. It is emptied, or it would come back.
  machineType: [['configuration.architectureConfiguration.amd64.machineType', 'configuration.machineType'], text],
  memoryOvercommit: [['configuration.developerConfiguration.memoryOvercommit'], num],
  cpuAllocationRatio: [['configuration.developerConfiguration.cpuAllocationRatio'], num],
  vmStateStorageClass: [['configuration.vmStateStorageClass'], text],
  workloadUpdateMethods: [['workloadUpdateStrategy.workloadUpdateMethods'], list],
  batchEvictionSize: [['workloadUpdateStrategy.batchEvictionSize'], num],
  batchEvictionInterval: [['workloadUpdateStrategy.batchEvictionInterval'], text],
}

/**
 * A merge patch with what was changed here and nothing else, so what someone
 * else changed meanwhile, or how it was installed (Helm, GitOps), stays. A
 * field that is not there is not removed either: that would leave an empty
 * object behind (`migrations: {}`).
 */
function patchOf(object: KObject) {
  const patch: Record<string, any> = {}
  const set = (path: string, value: unknown) => {
    const keys = path.split('.')
    if (value === null && keys.reduce<any>((at, key) => at?.[key], object.spec) === undefined) return
    const last = keys.pop()!
    keys.reduce((at, key) => (at[key] ??= {}), (patch.spec ??= {}))[last] = value
  }
  for (const key of changed.value) {
    const [paths, value] = FIELDS[key] as [string[], (v: unknown) => unknown]
    paths.forEach((path, i) => set(path, i ? null : value(form[key])))
  }
  return patch
}

const fields = ref<HTMLFieldSetElement | null>(null)
async function save() {
  tried.value = true
  error.value = null
  if (Object.keys(problems.value).length) {
    error.value = 'Some numbers are not right. They are marked below.'
    await nextTick()
    return fields.value!.querySelector<HTMLElement>('[aria-invalid]')!.focus()
  }
  const object = kv.value!
  busy.value = true
  try {
    const target = { apiVersion: 'kubevirt.io/v1', resource: 'kubevirts', namespace: object.metadata.namespace, name: object.metadata.name }
    const patch = patchOf(object)
    await k8s.patch(target, patch, 'merge', { dryRun: true })
    load(await k8s.patch(target, patch, 'merge'))
    tried.value = false
    toast('success', 'KubeVirt configuration saved', 'virt-operator rolls the change out to its components.')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

// Leaving takes the changes along: ask first. Closing the tab gets the browser's own question.
onScopeDispose(
  useRouter().beforeEach(async (to, from) => {
    if (!dirty.value || to.path === from.path || to.name === 'login') return true
    return !!(await confirm({ title: 'Leave without saving', message: 'Your changes to the KubeVirt configuration are not saved, and leaving loses them.', confirmText: 'Discard changes', danger: true }))
  }),
)
const hold = (e: BeforeUnloadEvent) => dirty.value && e.preventDefault()
window.addEventListener('beforeunload', hold)
onScopeDispose(() => window.removeEventListener('beforeunload', hold))

function yaml(object: KObject, title: string) {
  openDialog(YamlDialog, { title, mode: 'view', object })
}
</script>

<template>
  <div class="space-y-3 p-3">
    <template v-if="cluster.discovery">
      <Notice v-if="!served" kind="warning" title="KubeVirt is not installed">This cluster does not serve kubevirt.io/v1 KubeVirt resources.</Notice>
      <LoadState v-else what="the KubeVirt configuration" :from="kubevirts" />
      <Notice v-if="served && !kv && !kubevirts.loading.value && !kubevirts.missing.value" kind="warning">No KubeVirt resource was found.</Notice>
    </template>
    <p v-if="!cluster.discovery || (served && kubevirts.loading.value)" role="status" class="p-2 text-fg-muted">Loading…</p>

    <template v-if="kv">
      <div class="card">
        <div class="card-header">
          <Fa :icon="faGears" class="text-fg-muted" />
          <h2 class="min-w-0 break-words">KubeVirt {{ kv.metadata.namespace }}/{{ kv.metadata.name }}</h2>
          <button type="button" class="btn btn-sm btn-ghost ml-auto" aria-label="YAML of KubeVirt" @click="yaml(kv, 'KubeVirt')"><Fa :icon="faFileCode" /> YAML</button>
        </div>
        <dl class="kv p-3">
          <dt>Phase</dt>
          <dd :class="kv.status?.phase === 'Deployed' ? 'text-ok' : 'text-warn'">{{ kv.status?.phase ?? '—' }}</dd>
          <dt>Version</dt>
          <dd>{{ kv.status?.observedKubeVirtVersion ?? '—' }} <span class="text-fg-muted">(operator {{ kv.status?.operatorVersion ?? '—' }}, target {{ kv.status?.targetKubeVirtVersion ?? '—' }})</span></dd>
          <dt>Registry</dt>
          <dd class="mono break-all">{{ kv.status?.observedKubeVirtRegistry ?? '—' }}</dd>
          <dt>Default architecture</dt>
          <dd>{{ kv.status?.defaultArchitecture ?? '—' }}</dd>
        </dl>
        <div class="px-3 pb-3"><ConditionsTable tabindex="0" role="region" aria-label="KubeVirt conditions" :conditions="kv.status?.conditions" :good-when-false="['Degraded', 'Progressing']" /></div>
      </div>

      <Notice v-if="allowed === false" kind="info">You can view this configuration but not change it.</Notice>
      <Notice v-if="staleWhileEditing" kind="warning">The configuration changed on the server while you were editing. Reset to load it. Saving writes only what you changed here.</Notice>
      <Notice v-if="error" kind="error">{{ error }}</Notice>

      <fieldset ref="fields" aria-label="KubeVirt configuration" class="grid min-w-0 gap-3 xl:grid-cols-2" :disabled="allowed !== true || busy">
        <div class="card xl:col-span-2">
          <div class="card-header"><h3>Feature gates</h3> <span class="chip">{{ form.featureGates.length }} enabled</span></div>
          <div class="grid gap-x-4 gap-y-1.5 p-3 sm:grid-cols-2 xl:grid-cols-3">
            <label v-for="gate in GATES" :key="gate.name" class="flex items-start gap-2 rounded px-1 py-0.5 hover:bg-surface-2">
              <input type="checkbox" class="mt-1 accent-[var(--accent)]" :checked="form.featureGates.includes(gate.name)" @change="toggle('featureGates', gate.name)" />
              <span>
                <span class="mono block">{{ gate.name }}</span>
                <span class="block text-xs text-fg-muted">{{ gate.hint }}</span>
              </span>
            </label>
          </div>
          <div class="flex flex-wrap items-center gap-2 border-t border-line p-3">
            <label class="text-fg-muted" :for="gateId">Other gates</label>
            <span v-for="gate in extraGates" :key="gate" class="chip mono h-7! max-w-full bg-accent-soft pr-0.5! text-accent">
              <span class="truncate">{{ gate }}</span>
              <button type="button" class="flex size-6 shrink-0 items-center justify-center rounded hover:text-bad" :aria-label="`Remove ${gate}`" @click="removeCustomGate(gate)"><Fa :icon="faXmark" /></button>
            </span>
            <input :id="gateId" ref="gateField" v-model="customGate" class="input mono w-56 max-w-full" placeholder="FeatureGateName" autocomplete="off" @keydown.enter.prevent="addCustomGate" />
            <button type="button" class="btn btn-sm" :disabled="!customGate.trim()" @click="addCustomGate"><Fa :icon="faPlus" /> Add</button>
          </div>
        </div>

        <div class="card">
          <h3 class="card-header">Live migration</h3>
          <div class="grid gap-3 p-3 sm:grid-cols-2">
            <Field v-slot="field" label="Parallel migrations (cluster)" :error="problems.parallelMigrationsPerCluster"><input v-bind="field" v-model="form.parallelMigrationsPerCluster" class="input" inputmode="numeric" placeholder="5" /></Field>
            <Field v-slot="field" label="Parallel outbound per node" :error="problems.parallelOutboundMigrationsPerNode"><input v-bind="field" v-model="form.parallelOutboundMigrationsPerNode" class="input" inputmode="numeric" placeholder="2" /></Field>
            <Field v-slot="field" label="Bandwidth per migration"><input v-bind="field" v-model="form.bandwidthPerMigration" class="input" placeholder="unlimited, e.g. 64Mi" /></Field>
            <Field v-slot="field" label="Completion timeout per GiB (s)" :error="problems.completionTimeoutPerGiB"><input v-bind="field" v-model="form.completionTimeoutPerGiB" class="input" inputmode="numeric" placeholder="150" /></Field>
            <Field v-slot="field" label="Progress timeout (s)" :error="problems.progressTimeout"><input v-bind="field" v-model="form.progressTimeout" class="input" inputmode="numeric" placeholder="150" /></Field>
            <Field v-slot="field" label="Dedicated migration network"><input v-bind="field" v-model="form.migrationNetwork" class="input" placeholder="NetworkAttachmentDefinition name" /></Field>
            <Field v-slot="field" label="Post-copy">
              <select v-bind="field" v-model="form.allowPostCopy" class="input"><option value="">default (off)</option><option value="true">allow</option><option value="false">disallow</option></select>
            </Field>
            <Field v-slot="field" label="Auto-converge">
              <select v-bind="field" v-model="form.allowAutoConverge" class="input"><option value="">default (off)</option><option value="true">allow</option><option value="false">disallow</option></select>
            </Field>
          </div>
        </div>

        <div class="card">
          <h3 class="card-header">Virtual machines</h3>
          <div class="grid gap-3 p-3 sm:grid-cols-2">
            <Field v-slot="field" label="Eviction strategy (node drain)">
              <select v-bind="field" v-model="form.evictionStrategy" class="input">
                <option value="">default (None)</option>
                <option value="None">None: VMs are shut down</option>
                <option value="LiveMigrate">LiveMigrate: the drain waits until they moved</option>
                <option value="LiveMigrateIfPossible">LiveMigrateIfPossible</option>
                <option value="External">External: another controller sees to it</option>
              </select>
            </Field>
            <Field v-slot="field" label="VM rollout strategy">
              <select v-bind="field" v-model="form.vmRolloutStrategy" class="input">
                <option value="">default (Stage)</option>
                <option value="Stage">Stage: changes apply on restart</option>
                <option value="LiveUpdate">LiveUpdate: hotplug where possible</option>
              </select>
            </Field>
            <Field v-slot="field" label="Default machine type (amd64)"><input v-bind="field" v-model="form.machineType" class="input mono" placeholder="q35" /></Field>
            <Field v-slot="field" label="Memory overcommit (%)" :error="problems.memoryOvercommit"><input v-bind="field" v-model="form.memoryOvercommit" class="input" inputmode="numeric" placeholder="100" /></Field>
            <Field v-slot="field" label="CPU allocation ratio" :error="problems.cpuAllocationRatio"><input v-bind="field" v-model="form.cpuAllocationRatio" class="input" inputmode="numeric" placeholder="10" /></Field>
            <Field v-slot="field" label="Persistent state storage class"><input v-bind="field" v-model="form.vmStateStorageClass" class="input" placeholder="for TPM/EFI state" /></Field>
          </div>
        </div>

        <div class="card xl:col-span-2">
          <div class="card-header flex-wrap"><h3>Workload updates</h3> <span class="text-xs font-normal text-fg-muted">How running VMs move to a new KubeVirt version</span></div>
          <div class="grid gap-3 p-3 sm:grid-cols-3">
            <div role="group" aria-label="Workload update methods">
              <span class="label">Methods</span>
              <label v-for="method in ['LiveMigrate', 'Evict']" :key="method" class="mr-4 inline-flex min-h-6 items-center gap-1.5"><input type="checkbox" class="accent-[var(--accent)]" :checked="form.workloadUpdateMethods.includes(method)" @change="toggle('workloadUpdateMethods', method)" /> {{ method }}</label>
            </div>
            <Field v-slot="field" label="Batch eviction size" :error="problems.batchEvictionSize"><input v-bind="field" v-model="form.batchEvictionSize" class="input" inputmode="numeric" placeholder="10" /></Field>
            <Field v-slot="field" label="Batch eviction interval"><input v-bind="field" v-model="form.batchEvictionInterval" class="input" placeholder="1m0s" /></Field>
          </div>
        </div>
      </fieldset>

      <div class="sticky bottom-0 flex items-center justify-end gap-2 rounded-md border border-line bg-surface-1/95 p-2 backdrop-blur">
        <span v-if="dirty" role="status" class="mr-auto text-warn">Unsaved changes</span>
        <button type="button" class="btn" :disabled="!dirty || busy" @click="reset"><Fa :icon="faRotateLeft" /> Reset</button>
        <button type="button" class="btn btn-primary" :disabled="!dirty || busy || allowed !== true" @click="save"><Fa :icon="faFloppyDisk" /> {{ busy ? 'Saving…' : 'Save' }}</button>
      </div>
    </template>

    <div v-if="cdiVersion" class="card">
      <div class="card-header">
        <Fa :icon="faFileImport" class="text-fg-muted" /> <h2>Containerized Data Importer</h2>
        <span class="chip">read-only</span>
        <button v-if="cdiConfig" type="button" class="btn btn-sm btn-ghost ml-auto" aria-label="YAML of CDIConfig" @click="yaml(cdiConfig, 'CDIConfig')"><Fa :icon="faFileCode" /> YAML</button>
      </div>
      <LoadState class="m-3" what="the CDI configuration" :from="cdiConfigs" />
      <p v-if="cdiConfigs.loading.value" class="p-3 text-fg-muted">Loading…</p>
      <dl v-else-if="!cdiConfigs.missing.value" class="kv p-3">
        <dt>Phase</dt>
        <dd :class="cdi?.status?.phase === 'Deployed' ? 'text-ok' : 'text-fg-muted'">{{ cdi?.status?.phase ?? '—' }} <span v-if="cdi?.status?.observedVersion" class="text-fg-muted">({{ cdi.status.observedVersion }})</span></dd>
        <dt>Upload proxy URL</dt>
        <dd class="mono break-all">{{ cdiConfig?.status?.uploadProxyURL ?? cdiConfig?.spec?.uploadProxyURLOverride ?? 'in-cluster service only' }}</dd>
        <dt>Scratch space class</dt>
        <dd>{{ cdiConfig?.status?.scratchSpaceStorageClass || 'cluster default' }}</dd>
        <dt>Filesystem overhead</dt>
        <dd>{{ cdiConfig?.status?.filesystemOverhead?.global ? `${(Number(cdiConfig.status.filesystemOverhead.global) * 100).toFixed(1)}%` : '—' }}</dd>
        <dt>Feature gates</dt>
        <dd>
          <span v-if="!(cdiConfig?.spec?.featureGates ?? []).length" class="text-fg-subtle">none</span>
          <span v-for="g in cdiConfig?.spec?.featureGates ?? []" :key="g" class="chip mono mr-1">{{ g }}</span>
        </dd>
        <dt>Import proxy</dt>
        <dd class="mono break-all">{{ cdiConfig?.status?.importProxy?.HTTPSProxy || cdiConfig?.status?.importProxy?.HTTPProxy || 'none' }}</dd>
        <dt>Importer pod resources</dt>
        <dd class="mono text-fg-muted">{{ podResources }}</dd>
      </dl>
    </div>
    <p class="text-xs text-fg-muted"><Fa :icon="faCodeBranch" /> Changes are applied as a merge patch; empty fields are removed so KubeVirt's defaults apply.</p>
  </div>
</template>
