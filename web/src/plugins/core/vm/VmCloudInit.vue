<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { faCloud, faFloppyDisk, faRotateLeft, faPlus, faEye, faEyeSlash } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { can } from '@/stores/access'
import { toast } from '@/services/dialogs'
import { liveInstance } from '@/util/kubevirt'
import Field from '@/components/ui/Field.vue'
import Notice from '@/components/ui/Notice.vue'
import YamlEditor from '@/components/common/YamlEditor.vue'
import { applyStructured, findCloudInit, lockedBecause, networkData, structuredProblems, toStructured, userData, withData } from './cloudinit'
import { useSaving } from './saving'
import { copy, disksOf, nextName, volumesOf } from './spec'
import { updateTemplate } from './update'
import { vNamed } from './yaml'

const props = defineProps<{ ctx: ObjectContext }>()

const volume = computed(() => findCloudInit(props.ctx.object?.spec?.template?.spec))
const live = computed(() => liveInstance(props.ctx.related.vmi))
const mayEdit = computed(() => can({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: props.ctx.namespace, name: props.ctx.name }) === true)
const userLocked = computed(() => lockedBecause(volume.value?.source, 'userData'))
const networkLocked = computed(() => lockedBecause(volume.value?.source, 'networkData'))

type Data = { user: string; network: string }
const same = (a: Data, b: Data) => a.user === b.user && a.network === b.network

/** What the server has, and what these edits began from. */
const server = computed<Data>(() => ({ user: userData(volume.value?.source), network: networkData(volume.value?.source) }))
const began = ref(server.value)
/** The two documents being edited. In the settings view, `fields` is what they become. */
const raw = reactive({ ...server.value })
const mode = ref<'structured' | 'raw'>('structured')
const read = computed(() => toStructured(raw.user, raw.network))
const fields = reactive({ ...read.value.fields })

const written = computed<Data>(() => {
  if (mode.value === 'raw') return { ...raw }
  const applied = applyStructured(raw.user, raw.network, fields)
  return { user: applied.userData, network: applied.networkData }
})
const dirty = computed(() => !same(written.value, began.value))
/** Somebody else saved while there are edits here. */
const moved = ref(false)

const touched = ref(false)
const problems = computed(() => (mode.value === 'structured' ? structuredProblems(fields) : {}))
const shown = computed(() => (touched.value ? problems.value : {}))
const { busy, error, saving } = useSaving()
const showPassword = ref(false)

function edit(data: Data) {
  Object.assign(raw, data)
  Object.assign(fields, read.value.fields)
  if (!read.value.parsed) mode.value = 'raw'
}
function load() {
  began.value = server.value
  edit(server.value)
  moved.value = touched.value = false
  error.value = null
}
load()
/** A part nobody is editing here follows the server. */
watch(server, (now) => {
  const [was, mine] = [began.value, written.value]
  if (same(now, was)) return
  const part = (key: keyof Data) => {
    if (mine[key] === was[key]) return now[key]
    if (now[key] !== was[key] && now[key] !== mine[key]) moved.value = true
    return mine[key]
  }
  edit({ user: part('user'), network: part('network') })
  began.value = now
})

/** Each view takes over what was typed in the other. */
function show(next: 'structured' | 'raw') {
  if (next === 'raw') Object.assign(raw, written.value)
  else Object.assign(fields, read.value.fields)
  mode.value = next
}

const form = ref<HTMLElement | null>(null)
async function save() {
  touched.value = true
  if (Object.keys(problems.value).length) {
    await nextTick()
    form.value!.querySelector<HTMLElement>('[aria-invalid=true]')!.focus()
    return
  }
  const { name, kind } = volume.value!
  const { user, network } = written.value
  const from = began.value
  const saved = await saving(() =>
    updateTemplate(props.ctx, (spec) => {
      const volumes = copy(volumesOf(spec))
      const drive = volumes.find((v) => v.name === name && v[kind])
      if (!drive) throw new Error('Somebody else has just removed the cloud-init drive.')
      if (!same({ user: userData(drive[kind]), network: networkData(drive[kind]) }, from)) throw new Error('Somebody else has just changed the cloud-init settings. Look at them first, then save again.')
      drive[kind] = withData(drive[kind], user === from.user ? null : user, network === from.network ? null : network)
      return { volumes }
    }),
  )
  if (!saved) return
  // The page may hear of it before or after this.
  began.value = { user, network }
  moved.value = false
  toast('success', 'Cloud-init saved', live.value ? 'The guest sees it after the VM restarts.' : undefined)
}

const addDrive = () =>
  saving(() =>
    updateTemplate(props.ctx, (spec) => {
      if (findCloudInit(spec)) throw new Error('Somebody else has just added one.')
      const volumes = copy(volumesOf(spec))
      const disks = copy(disksOf(spec))
      const taken = [...volumes, ...disks].map((v) => v.name)
      const name = taken.includes('cloudinitdisk') ? nextName('cloudinitdisk', taken) : 'cloudinitdisk'
      volumes.push({ name, cloudInitNoCloud: { userData: '#cloud-config\n' } })
      disks.push({ name, disk: { bus: 'virtio' } })
      return { volumes, domain: { devices: { disks } } }
    }),
  )
</script>

<template>
  <div class="flex h-full flex-col gap-3 p-3">
    <Notice v-if="!ctx.object" kind="info">Cloud-init belongs to a VirtualMachine definition.</Notice>
    <template v-else-if="!volume">
      <Notice kind="info" title="No cloud-init drive">
        Cloud-init configures users, SSH keys and networking on first boot of most cloud images.
        <div class="mt-2">
          <button type="button" class="btn btn-primary" :disabled="!mayEdit || busy" @click="addDrive"><Fa :icon="faPlus" /> Add a cloud-init drive</button>
        </div>
      </Notice>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </template>
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span class="font-medium break-all"><Fa :icon="faCloud" class="mr-2 text-fg-muted" />{{ volume.kind === 'cloudInitNoCloud' ? 'NoCloud' : 'ConfigDrive' }} drive “{{ volume.name }}”</span>
        <div role="group" aria-label="View" class="flex flex-wrap gap-1">
          <button type="button" class="btn btn-sm" :class="mode === 'structured' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="mode === 'structured'" :disabled="!read.parsed" @click="show('structured')">Settings</button>
          <button type="button" class="btn btn-sm" :class="mode === 'raw' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="mode === 'raw'" @click="show('raw')">Raw user data &amp; network config</button>
        </div>
        <div class="ml-auto flex gap-1.5">
          <button type="button" class="btn" :disabled="(!dirty && !moved) || busy" @click="load"><Fa :icon="faRotateLeft" /> Revert</button>
          <button type="button" class="btn btn-primary" :disabled="!dirty || busy || !mayEdit" @click="save"><Fa :icon="faFloppyDisk" /> {{ busy ? 'Saving…' : 'Save' }}</button>
        </div>
      </div>
      <Notice v-if="userLocked" kind="info">{{ userLocked }}</Notice>
      <Notice v-if="networkLocked" kind="info">{{ networkLocked }}</Notice>
      <Notice v-if="!read.parsed" kind="warning">This is not plain cloud-config YAML, so it can only be edited raw.</Notice>
      <Notice v-if="live" kind="info">Changes reach the guest after the VM restarts; per-instance modules only run again if the instance ID changes.</Notice>
      <Notice v-if="moved" kind="warning" title="Somebody else changed this while you were editing" role="alert">Save replaces their version with yours. Revert drops your changes and shows theirs.</Notice>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>

      <div v-if="mode === 'structured'" ref="form" class="grid max-w-4xl gap-4 lg:grid-cols-2">
        <fieldset class="card min-w-0 space-y-3 p-3" :disabled="!mayEdit || !!userLocked">
          <h2 class="panel-title">User</h2>
          <Field v-slot="bind" label="User">
            <input v-bind="bind" v-model="fields.user" class="input" placeholder="image default (e.g. fedora, ubuntu)" autocomplete="off" />
          </Field>
          <Field v-slot="bind" label="Password" hint="Stored in plain text in the VM definition, readable by anyone who can read the VM.">
            <div class="relative">
              <input v-bind="bind" v-model="fields.password" :type="showPassword ? 'text' : 'password'" class="input pr-8" placeholder="none, SSH keys only" autocomplete="new-password" />
              <button type="button" class="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center text-fg-subtle hover:text-fg" aria-label="Show the password" :aria-pressed="showPassword" @click="showPassword = !showPassword"><Fa :icon="showPassword ? faEyeSlash : faEye" /></button>
            </div>
          </Field>
          <Field v-slot="bind" label="SSH public keys">
            <textarea v-bind="bind" v-model="fields.sshKeys" class="input mono h-28" placeholder="ssh-ed25519 AAAA… user@host (one per line)" spellcheck="false" />
          </Field>
          <Field v-slot="bind" label="Hostname" :error="shown.hostname">
            <input v-bind="bind" v-model="fields.hostname" class="input" :placeholder="ctx.name" autocomplete="off" spellcheck="false" />
          </Field>
          <label class="flex items-center gap-2"><input v-model="fields.upgrade" type="checkbox" class="accent-[var(--accent)]" /> Upgrade packages on first boot</label>
        </fieldset>
        <fieldset class="card min-w-0 space-y-3 p-3" :disabled="!mayEdit || !!networkLocked">
          <h2 class="panel-title">Network (first interface)</h2>
          <Field v-slot="bind" label="IP configuration">
            <select v-bind="bind" v-model="fields.ipMode" class="input">
              <option value="unset">Leave as is{{ raw.network ? ' (custom network config)' : ' (image default, usually DHCP)' }}</option>
              <option value="dhcp">DHCP</option>
              <option value="static">Static</option>
            </select>
          </Field>
          <template v-if="fields.ipMode === 'static'">
            <Field v-slot="bind" label="Address (CIDR)" :error="shown.address">
              <input v-bind="bind" v-model="fields.address" class="input mono" placeholder="192.168.10.20/24" />
            </Field>
            <Field v-slot="bind" label="Gateway" :error="shown.gateway">
              <input v-bind="bind" v-model="fields.gateway" class="input mono" placeholder="192.168.10.1" />
            </Field>
            <Field v-slot="bind" label="DNS servers" :error="shown.dns">
              <input v-bind="bind" v-model="fields.dns" class="input mono" placeholder="1.1.1.1 9.9.9.9" />
            </Field>
          </template>
          <p class="text-xs text-fg-muted">On the pod network with masquerade, KubeVirt runs DHCP for the guest; static addresses are for bridged or Multus networks.</p>
        </fieldset>
      </div>

      <div v-else class="grid min-h-[420px] flex-1 gap-3 xl:grid-cols-2">
        <div v-named="'User data'" class="flex min-h-0 min-w-0 flex-col">
          <h2 class="label">User data</h2>
          <div class="min-h-[360px] flex-1"><YamlEditor v-model="raw.user" label="User data" :readonly="!mayEdit || !!userLocked" /></div>
        </div>
        <div v-named="'Network config'" class="flex min-h-0 min-w-0 flex-col">
          <h2 class="label">Network config (optional)</h2>
          <div class="min-h-[360px] flex-1"><YamlEditor v-model="raw.network" label="Network config" :readonly="!mayEdit || !!networkLocked" /></div>
        </div>
      </div>
    </template>
  </div>
</template>
