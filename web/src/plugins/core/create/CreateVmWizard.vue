<script setup lang="ts">
/**
 * Create: Virtual Machine — Proxmox's wizard, step for step, producing a
 * KubeVirt VirtualMachine with DataVolume templates for its disks.
 */
import { computed, reactive, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  faDesktop, faCircleInfo, faCompactDisc, faMicrochip, faHardDrive, faMemory, faNetworkWired, faCloud, faClipboardCheck,
  faGears, faPlus, faTrash, faCheck,
} from '@fortawesome/free-solid-svg-icons'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import YamlEditor from '@/components/common/YamlEditor.vue'
import { useInventory } from '@/plugins/core/inventory'
import { useCluster } from '@/stores/cluster'
import { useWatch } from '@/stores/watch'
import { k8s, vmApi } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { openTaskLog } from '@/services/dialogs'
import { routeTo } from '@/util/nav'
import { bytes, isDnsLabel, quantity } from '@/util/format'
import FormRow from './FormRow.vue'
import WizardFrame from './WizardFrame.vue'
import NamespaceSelect from './NamespaceSelect.vue'
import { ensureNamespace, isNewNamespace } from './namespaces'
import StorageClassSelect from './StorageClassSelect.vue'
import { condition } from '@/util/kubevirt'
import { useDiscard } from './discard'
import { useSteps, type Problem } from './steps'
import { dataSourceGib, exactGibFor, formatHint, imageGib, isArchive, pvcGib, useDataSources, useImageProbe, useImages } from './helpers'
import { useCpuModels } from './cpuModels'
import { CONTAINER_DISKS, PLATFORM, architectureOf, buildVm, defaultModel, diskLabel, toYaml, usualHardware, type BootSource, type DiskModel, type VmModel } from './vmBuilder'

export interface WizardPreset {
  namespace?: string
  source?: BootSource
  iso?: { namespace: string; name: string; sizeGib: number }
  clone?: { kind: 'datasource' | 'pvc'; namespace: string; name: string; sizeGib: number }
  url?: string
}

const props = defineProps<{ preset?: WizardPreset }>()
const emit = defineEmits<{ close: [result?: unknown] }>()

const router = useRouter()
const inv = useInventory()
const cluster = useCluster()
const { isos, disks: imageDisks, synced: imagesSynced, error: imagesError, retry: retryImages } = useImages()
const { sources: dataSources } = useDataSources()
const cpuModels = useCpuModels()
const hostCpuModel = computed(() => model.cpuModel === 'host-model' || model.cpuModel === 'host-passthrough' || !model.cpuModel)

const initialNamespace = props.preset?.namespace ?? (inv.reachableNamespaces.includes('default') ? 'default' : (inv.reachableNamespaces[0] ?? 'default'))
const model = reactive<VmModel>(defaultModel(initialNamespace))
if (props.preset?.source) model.source = props.preset.source
if (props.preset?.iso) model.iso = props.preset.iso
if (props.preset?.clone) model.clone = props.preset.clone
if (props.preset?.url) model.url = props.preset.url
// The root disk of a container-disk VM is the image itself; the watch below
// only reacts to a *change* of source, so the starting source needs the same.
if (model.source === 'container') model.disks = []

const { touch, leave } = useDiscard('this virtual machine', () => emit('close'))
const uid = useId()

const tagsText = ref('')
watch(tagsText, (text) => (model.tags = text.split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean)))

// --- catalog data ------------------------------------------------------------------------

const instancetypes = useWatch(() => {
  const version = cluster.versionFor('instancetype.kubevirt.io', 'virtualmachineclusterinstancetypes')
  return version ? { apiVersion: version, resource: 'virtualmachineclusterinstancetypes' } : null
})
const preferences = useWatch(() => {
  const version = cluster.versionFor('instancetype.kubevirt.io', 'virtualmachineclusterpreferences')
  return version ? { apiVersion: version, resource: 'virtualmachineclusterpreferences' } : null
})
const nads = useWatch(() => {
  const version = cluster.versionFor('k8s.cni.cncf.io', 'network-attachment-definitions')
  return version && isDnsLabel(model.namespace) ? { apiVersion: version, resource: 'network-attachment-definitions', namespace: model.namespace } : null
})

const sortedByName = <T extends { metadata: { name: string } }>(list: T[]) => [...list].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name, undefined, { numeric: true }))
const instancetypeList = computed(() => sortedByName(instancetypes.items.value))
const preferenceList = computed(() => sortedByName(preferences.items.value))

const selectedInstancetype = computed(() => instancetypeList.value.find((i) => i.metadata.name === model.instancetype))

const clonablePvcs = computed(() => inv.pvcs.filter((p) => p.status?.phase === 'Bound'))

// --- choices that imply others -----------------------------------------------------------

// The machine the nodes can run, but for what the person chose already.
watch(
  cpuModels.architecture,
  (now, before = 'amd64') => {
    for (const key of ['machine', 'firmware', 'cpuModel'] as const) {
      if (model[key] === PLATFORM[before][key]) Object.assign(model, { [key]: PLATFORM[now][key] })
    }
  },
  { immediate: true },
)

const usual = (architecture = architectureOf(model.machine)) => usualHardware(model.osType, architecture)
const emptyDisk = (size: number): DiskModel => ({ size, storageClass: model.disks[0]?.storageClass ?? null, bus: usual().bus, cache: '', accessMode: null, volumeMode: null })
/** The person chose the root disk's size: it is only ever raised from here on. */
const rootSized = ref(false)
function rootAtLeast(gib: number) {
  if (model.disks[0] && model.disks[0].size < gib) model.disks[0].size = gib
}

/** What Windows changed, to change back. */
let beforeWindows: Partial<VmModel> = {}
watch(
  () => model.osType,
  (os, before) => {
    model.disks.forEach((d) => (d.bus = usual().bus))
    model.nicModel = usual().nicModel
    if (os === 'windows') {
      beforeWindows = { firmware: model.firmware, secureBoot: model.secureBoot, tpm: model.tpm, cloudInit: model.cloudInit, memoryMib: model.memoryMib }
      Object.assign(model, { firmware: 'uefi', secureBoot: architectureOf(model.machine) === 'amd64', tpm: true, cloudInit: false, memoryMib: Math.max(model.memoryMib, 4096) })
      if (model.source !== 'container') rootAtLeast(64)
    } else if (before === 'windows') {
      Object.assign(model, beforeWindows)
    }
  },
)
// The nodes can become known, or the machine be changed, after Windows was chosen.
watch(
  () => architectureOf(model.machine),
  (now, before) => {
    const [was, is] = [usual(before), usual(now)]
    const moved = <T,>(value: T, from: T, to: T) => (value === from ? to : value)
    for (const d of model.disks) d.bus = moved(d.bus, was.bus, is.bus)
    model.nicModel = moved(model.nicModel, was.nicModel, is.nicModel)
    model.secureBoot = now === 'amd64' && model.osType === 'windows'
    beforeWindows.firmware = PLATFORM[now].firmware
  },
)
watch(
  () => model.firmware,
  (firmware) => {
    if (firmware !== 'uefi') model.secureBoot = false
  },
  { flush: 'sync' },
)

watch(
  () => model.source,
  (source, before) => {
    // A container image is its own root disk; every other source fills the first one here.
    if (source === 'container') model.disks.shift()
    if (before === 'container') {
      model.disks.unshift(emptyDisk(model.osType === 'windows' ? 64 : 20))
      rootSized.value = false
    }
    if (source === 'clone' && model.clone) rootAtLeast(model.clone.sizeGib)
  },
)
watch(
  () => model.clone,
  (clone) => {
    if (clone) rootAtLeast(clone.sizeGib)
  },
  { immediate: true },
)
// A network belongs to its namespace.
watch(
  () => model.namespace,
  () => (model.networkAttachment = ''),
)

watch(
  () => model.containerImage,
  (image) => {
    const known = CONTAINER_DISKS.find((c) => c.image === image)
    if (known && (model.ciUser === 'admin' || CONTAINER_DISKS.some((c) => c.user === model.ciUser))) model.ciUser = known.user
  },
  { immediate: true },
)

// An imported image's root disk is sized from what the server reads of it.
const { probe: urlProbe, probing: urlProbing } = useImageProbe(computed(() => (model.source === 'url' ? model.url : '')))
const urlNeedsGib = computed(() => (urlProbe.value?.virtualSize ? exactGibFor(urlProbe.value.virtualSize) : null))
watch(urlNeedsGib, (gib) => {
  if (!gib) return
  if (rootSized.value) rootAtLeast(gib)
  else model.disks[0].size = gib
})
const urlHint = computed(() => {
  if (urlProbing.value) return 'Reading the image’s size…'
  const found = urlProbe.value
  if (!found) return formatHint(model.url)
  if (urlNeedsGib.value) return `${found.format}, ${bytes(found.virtualSize!)} expanded: the root disk needs ${urlNeedsGib.value} GiB.`
  return `${found.format}${found.fileSize ? `, ${bytes(found.fileSize)}` : ''}: the size inside is only known once downloaded. Size the root disk for the expanded image.`
})

/** The picked ISO and clone source, as the values of their lists. */
const pickedIso = computed({
  get: () => (model.iso ? `${model.iso.namespace}/${model.iso.name}` : ''),
  set: (key) => {
    const dv = isos.value.find((d) => `${d.metadata.namespace}/${d.metadata.name}` === key)
    model.iso = dv ? { namespace: dv.metadata.namespace!, name: dv.metadata.name, sizeGib: imageGib(dv) } : null
  },
})
const pickedClone = computed({
  get: () => (model.clone ? `${model.clone.kind}|${model.clone.namespace}|${model.clone.name}` : ''),
  set: (key) => {
    const [kind, namespace, name] = key.split('|')
    const named = (o: { metadata: { namespace?: string; name: string } }) => o.metadata.namespace === namespace && o.metadata.name === name
    if (kind === 'datasource') model.clone = { kind, namespace, name, sizeGib: dataSourceGib(dataSources.value.find(named)) }
    else if (kind === 'pvc') model.clone = { kind, namespace, name, sizeGib: pvcGib(inv.pvcs.find(named)) }
    else model.clone = null
  },
})
const unready = (o: any) => condition(o, 'Ready')?.status === 'False'

function addDisk() {
  touch()
  model.disks.push(emptyDisk(10))
}
function removeDisk(index: number) {
  touch()
  model.disks.splice(index, 1)
}

// --- steps and validation -------------------------------------------------------------

const steps = [
  { id: 'general', title: 'General', icon: faCircleInfo },
  { id: 'os', title: 'OS', icon: faCompactDisc },
  { id: 'system', title: 'System', icon: faGears },
  { id: 'disks', title: 'Disks', icon: faHardDrive },
  { id: 'cpu', title: 'CPU', icon: faMicrochip },
  { id: 'memory', title: 'Memory', icon: faMemory },
  { id: 'network', title: 'Network', icon: faNetworkWired },
  { id: 'cloudinit', title: 'Cloud-Init', icon: faCloud },
  { id: 'confirm', title: 'Confirm', icon: faClipboardCheck },
] as const
type StepId = (typeof steps)[number]['id']

const { step, invalid, marked, texts, errorAt, goToProblem } = useSteps<StepId>(steps.map((s) => s.id), () => problems.value)

const problems = computed<Record<StepId, Record<string, Problem>>>(() => {
  const p: Record<StepId, Record<string, Problem>> = { general: {}, os: {}, system: {}, disks: {}, cpu: {}, memory: {}, network: {}, cloudinit: {}, confirm: {} }
  const taken = built.value.vm.spec.dataVolumeTemplates?.map((t: any) => t.metadata.name).find((disk: string) => inv.pvcs.some((c) => c.metadata.namespace === model.namespace && c.metadata.name === disk))
  if (!model.namespace) p.general.namespace = { text: 'Choose a namespace', missing: true }
  else if (!isDnsLabel(model.namespace)) p.general.namespace = { text: 'The namespace is not a valid name' }
  if (!model.name) p.general.name = { text: 'A name is required', missing: true }
  else if (!isDnsLabel(model.name) || model.name.length > 45) p.general.name = { text: 'The name must be lowercase letters, digits and dashes (at most 45 characters)' }
  else if (inv.vms.some((v) => v.metadata.namespace === model.namespace && v.metadata.name === model.name)) p.general.name = { text: `A VM named ${model.name} already exists in ${model.namespace}` }
  else if (taken) p.general.name = { text: `A disk named ${taken} already exists in ${model.namespace}. Choose another name, or remove that disk first` }
  if (model.tags.some((t) => !/^[a-z0-9]([-a-z0-9_.]*[a-z0-9])?$/.test(t) || t.length > 63)) p.general.tags = { text: 'Tags may contain lowercase letters, digits, dashes, dots and underscores' }

  if (model.source === 'iso' && !model.iso) p.os.source = { text: 'Choose an ISO image', missing: true }
  if (model.source === 'url' && !model.url) p.os.source = { text: 'Enter the address of the disk image', missing: true }
  else if (model.source === 'url' && !/^https?:\/\/\S+$/.test(model.url)) p.os.source = { text: 'The address must start with http:// or https://' }
  else if (model.source === 'url' && isArchive(model.url)) p.os.source = { text: formatHint(model.url)! }
  if (model.source === 'clone' && !model.clone) p.os.source = { text: 'Choose a disk or golden image to clone', missing: true }
  if (model.source === 'container' && !model.containerImage) p.os.source = { text: 'Enter a container disk image' }

  model.disks.forEach((d, i) => {
    if (!(d.size > 0)) p.disks[i] = { text: `${diskName(i)}: the size must be more than 0` }
  })
  if (model.source === 'clone' && model.clone && model.disks[0].size < model.clone.sizeGib) p.disks[0] = { text: `The root disk must be at least ${model.clone.sizeGib} GiB, the size of the clone source` }
  if (model.source === 'url' && urlNeedsGib.value && model.disks[0].size < urlNeedsGib.value) p.disks[0] = { text: `The root disk must be at least ${urlNeedsGib.value} GiB, the image's expanded size` }

  if (model.useInstancetype) {
    if (!model.instancetype) p.cpu.instancetype = { text: 'Choose an instance type', missing: true }
  } else {
    for (const part of ['sockets', 'cores', 'threads'] as const) {
      if (!Number.isInteger(model[part]) || model[part] < 1) p.cpu[part] = { text: `The number of ${part} must be a whole number of at least 1` }
    }
    const cpuTrouble = cpuModels.unrunnable(model.cpuModel)
    if (cpuTrouble) p.cpu.model = { text: cpuTrouble }
    if (!(model.memoryMib >= 128)) p.memory.memory = { text: 'Memory must be at least 128 MiB' }
    if (model.memoryRequestMib !== null && model.memoryRequestMib < 1) p.memory.request = { text: 'The request must be more than 0' }
    else if (model.memoryRequestMib !== null && model.memoryRequestMib > model.memoryMib) p.memory.request = { text: 'The request cannot exceed the guest memory' }
  }

  if (model.network !== 'none' && model.mac && !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(model.mac)) p.network.mac = { text: 'The MAC address must look like 02:00:00:aa:bb:cc' }

  if (model.source !== 'iso' && model.cloudInit && model.ciRaw && !model.ciUserData.trim()) p.cloudinit.userData = { text: 'User data is empty' }
  return p
})
function diskName(index: number): string {
  return index === 0 && model.source !== 'container' ? 'rootdisk' : `disk${index}`
}

// --- confirm ----------------------------------------------------------------------------

const built = computed(() => buildVm(model))
// The password goes into a Secret; it does not have to be on screen.
const HIDDEN = '(hidden)'
const yaml = computed(() => toYaml(buildVm(model.ciPassword ? { ...model, ciPassword: HIDDEN } : model)))
const validation = ref<{ ok: boolean; message: string } | null>(null)
const checking = ref(false)
const creating = ref(false)
// What was checked is no longer what would be created.
watch(built, () => (validation.value = null))

async function validate() {
  validation.value = null
  if (isNewNamespace(model.namespace)) {
    validation.value = { ok: true, message: `The namespace ${model.namespace} does not exist yet; it is created when you finish, and the API server checks the VM then.` }
    return
  }
  checking.value = true
  try {
    await k8s.create({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: model.namespace }, built.value.vm, { dryRun: true })
    validation.value = { ok: true, message: 'The API server accepts this virtual machine.' }
  } catch (e) {
    validation.value = { ok: false, message: errorMessage(e) }
  } finally {
    checking.value = false
  }
}

async function submit() {
  if (creating.value || goToProblem()) return
  creating.value = true
  validation.value = null
  const { vm, extraObjects } = built.value
  try {
    await ensureNamespace(model.namespace)
    // A refusal the API server would give (a quota, a webhook, a bad field)
    // belongs here, with the wizard still open to fix it, not on the page of
    // a VM that will never exist.
    await k8s.create({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: model.namespace }, vm, { dryRun: true })
    const result = await vmApi.create(vm, { extraObjects, start: model.start })
    openTaskLog(result.task)
    emit('close', result)
    router.push(routeTo({ kind: 'vm', name: model.name, namespace: model.namespace }))
  } catch (e) {
    validation.value = { ok: false, message: errorMessage(e) }
  } finally {
    creating.value = false
  }
}

const summary = computed(() => {
  const rows: Array<[string, string]> = [
    ['Name', `${model.namespace}/${model.name}`],
    ['OS type', model.osType],
  ]
  switch (model.source) {
    case 'iso':
      rows.push(['Boot', `ISO ${model.iso?.namespace}/${model.iso?.name} (cloned into ${model.name}-cdrom)`])
      break
    case 'url':
      rows.push(['Boot', `disk image imported from ${model.url}`])
      break
    case 'clone':
      rows.push(['Boot', `clone of ${model.clone?.kind === 'datasource' ? 'golden image' : 'disk'} ${model.clone?.namespace}/${model.clone?.name}`])
      break
    case 'container':
      rows.push(['Boot', `container disk ${model.containerImage} (ephemeral root disk)`])
      break
    case 'blank':
      rows.push(['Boot', 'network (PXE), then an empty disk'])
  }
  rows.push(['Firmware', `${model.firmware === 'uefi' ? `UEFI${model.secureBoot ? ' + Secure Boot' : ''}` : 'BIOS'} · ${model.machine}${model.tpm ? ' · TPM' : ''}`])
  model.disks.forEach((d, i) => rows.push([diskName(i) === 'rootdisk' ? 'Root disk' : `Disk ${i}`, diskLabel(d)]))
  rows.push(['CPU', model.useInstancetype ? `instance type ${model.instancetype}` : `${model.sockets * model.cores * model.threads} vCPU (${model.sockets}s/${model.cores}c/${model.threads}t, ${model.cpuModel})`])
  rows.push(['Memory', model.useInstancetype ? bytes(quantity(selectedInstancetype.value?.spec?.memory?.guest)) : bytes(model.memoryMib * 1024 * 1024)])
  if (model.preference) rows.push(['Preference', model.preference])
  rows.push(['Network', [model.network === 'none' ? '' : `pod network (${model.network}, ${model.nicModel})`, model.networkAttachment].filter(Boolean).join(' + ') || 'none'])
  rows.push(['Cloud-Init', model.cloudInit && model.source !== 'iso' ? (model.ciRaw ? 'custom user data' : `user ${model.ciUser || '(image default)'}${model.ciPassword ? ', password' : ''}${model.ciSshKeys.trim() ? ', SSH keys' : ''}`) : 'off'])
  if (built.value.extraObjects.length) rows.push(['Secrets', built.value.extraObjects.map((o) => o.metadata.name).join(', ')])
  return rows
})
</script>

<template>
  <WizardFrame v-model="step" title="Create: Virtual Machine" :icon="faDesktop" :steps="steps" :marked="marked" :busy="creating" @leave="leave" @input="touch" @change="touch">
    <!-- General -->
    <div v-if="step === 'general'" class="max-w-2xl space-y-3">
      <FormRow v-slot="field" label="Namespace" required :error="model.namespace ? null : errorAt('namespace')" hint="Proxmox's resource pool: RBAC and quotas apply per namespace.">
        <NamespaceSelect v-bind="field" v-model="model.namespace" />
      </FormRow>
      <FormRow v-slot="field" label="Name" required :error="errorAt('name')">
        <input v-bind="field" v-model.trim="model.name" class="input" placeholder="my-vm" spellcheck="false" autofocus />
      </FormRow>
      <FormRow v-slot="field" label="Description">
        <textarea v-bind="field" v-model="model.description" class="input h-16 resize-y" />
      </FormRow>
      <FormRow v-slot="field" label="Tags" :error="errorAt('tags')" hint="Separate with commas; shown in the Tag View.">
        <input v-bind="field" v-model="tagsText" class="input" placeholder="web, production" />
      </FormRow>
      <FormRow group label="Start after created">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.start" type="checkbox" class="accent-[var(--accent)]" /> Run the VM as soon as it is created (run strategy Always)</label>
      </FormRow>
    </div>

    <!-- OS -->
    <div v-else-if="step === 'os'" class="max-w-2xl space-y-3">
      <FormRow v-slot="field" label="Guest OS type">
        <select v-bind="field" v-model="model.osType" class="input">
          <option value="linux">Linux (virtio devices, cloud-init)</option>
          <option value="windows">Microsoft Windows (SATA, e1000e, Hyper-V enlightenments, UEFI + TPM)</option>
          <option value="other">Other</option>
        </select>
      </FormRow>
      <FormRow group label="Boot source" required>
        <div class="grid gap-1.5">
          <label v-for="option in [
            { value: 'container', title: 'Container disk', text: 'A cloud image from a registry, booted fresh each start (root disk is ephemeral).' },
            { value: 'clone', title: 'Clone a disk or golden image', text: 'Copy an existing PVC or CDI DataSource. Fast on storage that supports CSI cloning.' },
            { value: 'url', title: 'Import a disk image from a URL', text: 'qcow2, raw, VMDK, VHD/VHDX, optionally xz/gz. CDI downloads and converts it with qemu-img.' },
            { value: 'iso', title: 'Install from an ISO image', text: 'Attach an ISO from the image library as a CD/DVD drive, with an empty disk to install onto.' },
            { value: 'blank', title: 'No media (network boot)', text: 'Boot via PXE onto an empty disk.' },
          ]" :key="option.value" class="flex cursor-pointer gap-2 rounded-md border px-3 py-2" :class="model.source === option.value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2'">
            <input v-model="model.source" type="radio" :name="`${uid}-source`" :value="option.value" class="mt-1 accent-[var(--accent)]" />
            <span><span class="block font-medium">{{ option.title }}</span><span class="block text-xs text-fg-muted">{{ option.text }}</span></span>
          </label>
        </div>
      </FormRow>

      <FormRow v-if="model.source === 'container'" v-slot="field" label="Image" required :error="errorAt('source')">
        <input v-bind="field" v-model.trim="model.containerImage" class="input mono" list="kve-container-disks" spellcheck="false" />
        <datalist id="kve-container-disks">
          <option v-for="c in CONTAINER_DISKS" :key="c.image" :value="c.image">{{ c.label }}</option>
        </datalist>
        <div class="mt-1.5 flex flex-wrap gap-1">
          <button v-for="c in CONTAINER_DISKS" :key="c.image" type="button" class="chip h-6 hover:bg-accent-soft hover:text-accent" @click="touch(); model.containerImage = c.image">{{ c.label }}</button>
        </div>
      </FormRow>

      <FormRow v-if="model.source === 'iso'" v-slot="field" label="ISO image" required :error="errorAt('source')" :hint="isos.length ? 'Stored in the image library; the VM gets its own copy.' : null">
        <select v-bind="field" v-model="pickedIso" class="input">
          <option value="">Choose an image</option>
          <option v-for="iso in isos" :key="iso.metadata.uid" :value="`${iso.metadata.namespace}/${iso.metadata.name}`" :disabled="iso.status?.phase !== 'Succeeded'">
            {{ iso.metadata.namespace }}/{{ iso.metadata.name }}{{ iso.status?.phase !== 'Succeeded' ? ` (${iso.status?.phase ?? 'pending'})` : '' }}
          </option>
        </select>
        <LoadError v-if="imagesError" class="mt-2" what="the image library" :error="imagesError" @retry="retryImages" />
        <Notice v-else-if="!imagesSynced" kind="loading" class="mt-2">Loading the image library…</Notice>
        <Notice v-else-if="!isos.length" kind="info" class="mt-2">No ISO images yet. Add one under Datacenter → Images with “Download from URL” or “Upload”.</Notice>
      </FormRow>

      <FormRow v-if="model.source === 'url'" v-slot="field" label="Image URL" required :error="errorAt('source')" :hint="urlHint">
        <input v-bind="field" v-model.trim="model.url" class="input mono" placeholder="https://images.example.com/debian-13-amd64.qcow2" spellcheck="false" />
      </FormRow>

      <FormRow v-if="model.source === 'clone'" v-slot="field" label="Source" required :error="errorAt('source')" hint="Cloning from another namespace needs permission to clone from it (datavolumes/source).">
        <select v-bind="field" v-model="pickedClone" class="input">
          <option value="">Choose what to copy</option>
          <optgroup v-if="dataSources.length" label="Golden images (DataSources)">
            <option v-for="ds in dataSources" :key="ds.metadata.uid" :value="`datasource|${ds.metadata.namespace}|${ds.metadata.name}`" :disabled="unready(ds)">{{ ds.metadata.namespace }}/{{ ds.metadata.name }}{{ unready(ds) ? ' (not ready)' : '' }}</option>
          </optgroup>
          <optgroup v-if="imageDisks.length" label="Disk templates (image library)">
            <option v-for="d in imageDisks" :key="d.metadata.uid" :value="`pvc|${d.metadata.namespace}|${d.metadata.name}`" :disabled="d.status?.phase !== 'Succeeded'">{{ d.metadata.namespace }}/{{ d.metadata.name }}{{ d.status?.phase !== 'Succeeded' ? ` (${d.status?.phase ?? 'pending'})` : '' }}</option>
          </optgroup>
          <optgroup label="Disks">
            <option v-for="p in clonablePvcs" :key="p.metadata.uid" :value="`pvc|${p.metadata.namespace}|${p.metadata.name}`">{{ p.metadata.namespace }}/{{ p.metadata.name }} ({{ p.status?.capacity?.storage }})</option>
          </optgroup>
        </select>
      </FormRow>

      <FormRow v-slot="field" label="Preference" hint="A cluster preference sets OS-appropriate device defaults (optional).">
        <select v-bind="field" v-model="model.preference" class="input">
          <option value="">none</option>
          <option v-for="p in preferenceList" :key="p.metadata.uid" :value="p.metadata.name">{{ p.metadata.name }}{{ p.metadata.annotations?.['openshift.io/display-name'] ? `: ${p.metadata.annotations['openshift.io/display-name']}` : '' }}</option>
        </select>
      </FormRow>
    </div>

    <!-- System -->
    <div v-else-if="step === 'system'" class="max-w-2xl space-y-3">
      <FormRow v-slot="field" label="Machine">
        <select v-bind="field" v-model="model.machine" class="input">
          <option value="q35">q35 (PCIe, recommended)</option>
          <option value="pc-q35-rhel9.6.0">pc-q35-rhel9.6.0 (pinned)</option>
          <option value="virt">virt (arm64)</option>
        </select>
      </FormRow>
      <FormRow v-slot="field" label="Firmware">
        <select v-bind="field" v-model="model.firmware" class="input">
          <option value="bios">SeaBIOS</option>
          <option value="uefi">OVMF (UEFI)</option>
        </select>
      </FormRow>
      <FormRow group label="Secure Boot" hint="Needs UEFI and an x86 machine; enables SMM.">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.secureBoot" type="checkbox" :disabled="model.firmware !== 'uefi' || architectureOf(model.machine) === 'arm64'" class="accent-[var(--accent)]" /> Enable Secure Boot</label>
      </FormRow>
      <FormRow group label="TPM" hint="An emulated TPM 2.0 (swtpm), e.g. for Windows 11.">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.tpm" type="checkbox" class="accent-[var(--accent)]" /> Add TPM</label>
      </FormRow>
      <FormRow group label="Graphics" :hint="!model.graphics && model.firmware === 'bios' ? 'A SeaBIOS guest without a display device can hang before it boots; keep it, or use UEFI to run headless.' : null">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.graphics" type="checkbox" class="accent-[var(--accent)]" /> VGA display (noVNC console)</label>
      </FormRow>
      <FormRow group label="Tablet pointer" hint="Keeps the mouse pointer in step in the noVNC console.">
        <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.tablet" type="checkbox" class="accent-[var(--accent)]" /> USB tablet input</label>
      </FormRow>
      <Notice kind="info">The QEMU guest agent reports IPs, users and filesystems and enables filesystem freeze for snapshots. Cloud-Init can install it for Linux guests.</Notice>
    </div>

    <!-- Disks -->
    <div v-else-if="step === 'disks'" class="space-y-3">
      <Notice v-if="model.source === 'container'" kind="info">The root disk comes from the container image and is reset on every start. Add persistent disks below if the guest needs to keep data.</Notice>
      <div v-for="(d, i) in model.disks" :key="i" class="card p-3">
        <div class="mb-2 flex items-center gap-2">
          <Fa :icon="faHardDrive" class="text-fg-muted" />
          <span class="font-semibold">{{ diskName(i) }}</span>
          <span class="text-xs text-fg-subtle">
            {{ i === 0 && model.source === 'url' ? 'imported from the URL' : i === 0 && model.source === 'clone' ? 'cloned from the source' : 'empty' }}
          </span>
          <button type="button" v-if="diskName(i) !== 'rootdisk'" class="btn btn-sm btn-ghost ml-auto text-bad" :aria-label="`Remove ${diskName(i)}`" @click="removeDisk(i)"><Fa :icon="faTrash" /> Remove</button>
        </div>
        <div class="grid gap-3 lg:grid-cols-2">
          <FormRow v-slot="field" label="Size (GiB)" required :error="errorAt(String(i))">
            <input v-bind="field" v-model.number="d.size" type="number" min="1" step="1" class="input" @input="i === 0 && (rootSized = true)" />
          </FormRow>
          <FormRow v-slot="field" label="Bus">
            <select v-bind="field" v-model="d.bus" class="input">
              <option value="virtio">VirtIO Block (fastest; drivers needed on Windows)</option>
              <option value="scsi">SCSI (supports hotplug, discard)</option>
              <option value="sata">SATA (widest compatibility)</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Storage">
            <StorageClassSelect v-bind="field" v-model="d.storageClass" />
          </FormRow>
          <FormRow v-slot="field" label="Cache">
            <select v-bind="field" v-model="d.cache" class="input">
              <option value="">Default (no cache)</option>
              <option value="none">none</option>
              <option value="writethrough">writethrough</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Access mode" hint="Default comes from the storage profile. ReadWriteMany enables live migration.">
            <select v-bind="field" v-model="d.accessMode" class="input">
              <option :value="null">storage profile default</option>
              <option value="ReadWriteMany">ReadWriteMany</option>
              <option value="ReadWriteOnce">ReadWriteOnce</option>
            </select>
          </FormRow>
          <FormRow v-slot="field" label="Volume mode">
            <select v-bind="field" v-model="d.volumeMode" class="input">
              <option :value="null">storage profile default</option>
              <option value="Block">Block</option>
              <option value="Filesystem">Filesystem</option>
            </select>
          </FormRow>
        </div>
      </div>
      <button type="button" class="btn" @click="addDisk"><Fa :icon="faPlus" /> Add disk</button>
    </div>

    <!-- CPU -->
    <div v-else-if="step === 'cpu'" class="max-w-2xl space-y-3">
      <FormRow group label="Sizing" :hint="instancetypes.synced.value && !instancetypeList.length ? 'This cluster has no instance types.' : null">
        <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1.5">
          <label class="flex min-h-6 items-center gap-2"><input v-model="model.useInstancetype" type="radio" :name="`${uid}-sizing`" :value="false" class="accent-[var(--accent)]" /> Custom CPU and memory</label>
          <label class="flex min-h-6 items-center gap-2"><input v-model="model.useInstancetype" type="radio" :name="`${uid}-sizing`" :value="true" :disabled="!instancetypeList.length" class="accent-[var(--accent)]" /> Instance type</label>
        </div>
      </FormRow>
      <template v-if="model.useInstancetype">
        <FormRow v-slot="field" label="Instance type" required :error="errorAt('instancetype')">
          <select v-bind="field" v-model="model.instancetype" class="input">
            <option value="">Choose an instance type</option>
            <option v-for="it in instancetypeList" :key="it.metadata.uid" :value="it.metadata.name">
              {{ it.metadata.name }}: {{ it.spec?.cpu?.guest }} vCPU, {{ it.spec?.memory?.guest }}
            </option>
          </select>
        </FormRow>
        <Notice kind="info">An instance type fixes CPU and memory; the Memory step is then informational.</Notice>
      </template>
      <template v-else>
        <FormRow v-slot="field" label="Sockets" :error="errorAt('sockets')"><input v-bind="field" v-model.number="model.sockets" type="number" min="1" class="input" /></FormRow>
        <FormRow v-slot="field" label="Cores" :error="errorAt('cores')"><input v-bind="field" v-model.number="model.cores" type="number" min="1" class="input" /></FormRow>
        <FormRow v-slot="field" label="Threads" :error="errorAt('threads')"><input v-bind="field" v-model.number="model.threads" type="number" min="1" class="input" /></FormRow>
        <FormRow group label="Total"><div class="pt-1.5">{{ model.sockets * model.cores * model.threads }} vCPU</div></FormRow>
        <FormRow v-slot="field" label="Type" :error="errorAt('model')" hint="host-model keeps VMs migratable between similar nodes; host-passthrough is fastest but pins to identical CPUs.">
          <input v-bind="field" v-model.trim="model.cpuModel" class="input" list="kve-cpu-models" />
          <datalist id="kve-cpu-models">
            <option value="host-model" />
            <option value="host-passthrough" />
            <option v-for="m in cpuModels.common.value.slice(0, 12)" :key="m" :value="m" />
          </datalist>
        </FormRow>
        <Notice v-if="cpuModels.mixed.value && hostCpuModel" kind="warning" title="Nodes have different CPUs">
          {{ Object.entries(cpuModels.hostModels.value).map(([n, m]) => `${n}: ${m}`).join(', ') }}. With the host's CPU model this VM can only live-migrate between nodes of the same kind.
          <template v-if="cpuModels.common.value.length">
            A model every node supports keeps it movable anywhere:
            <button type="button" class="text-fg underline" @click="touch(); model.cpuModel = cpuModels.common.value[0]">use {{ cpuModels.common.value[0] }}</button>.
          </template>
        </Notice>
      </template>
    </div>

    <!-- Memory -->
    <div v-else-if="step === 'memory'" class="max-w-2xl space-y-3">
      <template v-if="model.useInstancetype">
        <Notice kind="info">Memory comes from the instance type{{ selectedInstancetype ? `: ${selectedInstancetype.spec?.memory?.guest}` : '' }}.</Notice>
      </template>
      <template v-else>
        <FormRow v-slot="field" label="Memory (MiB)" required :error="errorAt('memory')" :hint="bytes(model.memoryMib * 1024 * 1024)">
          <input v-bind="field" v-model.number="model.memoryMib" type="number" min="128" step="256" class="input" />
          <div class="mt-1.5 flex flex-wrap gap-1">
            <button v-for="size in [1024, 2048, 4096, 8192, 16384, 32768]" :key="size" type="button" class="chip h-6 hover:bg-accent-soft hover:text-accent" @click="touch(); model.memoryMib = size">{{ size / 1024 }} GiB</button>
          </div>
        </FormRow>
        <FormRow v-slot="field" label="Minimum request (MiB)" :error="errorAt('request')" hint="Optional. Lower than the guest memory lets the scheduler overcommit, like ballooning's minimum in Proxmox.">
          <input v-bind="field" :value="model.memoryRequestMib ?? ''" type="number" min="64" step="256" class="input" placeholder="same as memory" @input="model.memoryRequestMib = ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null" />
        </FormRow>
      </template>
    </div>

    <!-- Network -->
    <div v-else-if="step === 'network'" class="max-w-2xl space-y-3">
      <FormRow v-slot="field" label="Pod network">
        <select v-bind="field" v-model="model.network" class="input">
          <option value="masquerade">Masquerade (NAT behind the pod IP, recommended)</option>
          <option value="bridge">Bridge (the guest takes the pod IP; blocks live migration)</option>
          <option value="none">No network device</option>
        </select>
      </FormRow>
      <FormRow v-slot="field" label="Model">
        <select v-bind="field" v-model="model.nicModel" class="input" :disabled="model.network === 'none' && !model.networkAttachment">
          <option value="virtio">VirtIO (paravirtualized)</option>
          <option value="e1000e">Intel E1000E</option>
        </select>
      </FormRow>
      <FormRow v-slot="field" label="MAC address" :error="errorAt('mac')" hint="Leave empty to generate one.">
        <input v-bind="field" v-model.trim="model.mac" class="input mono" placeholder="auto" :disabled="model.network === 'none'" />
      </FormRow>
      <FormRow v-slot="field" label="Secondary network" :hint="nads.items.value.length ? 'A Multus NetworkAttachmentDefinition in this namespace, bridged.' : 'No NetworkAttachmentDefinitions (Multus) in this namespace.'">
        <select v-bind="field" v-model="model.networkAttachment" class="input" :disabled="!nads.items.value.length">
          <option value="">none</option>
          <option v-for="n in nads.items.value" :key="n.metadata.uid" :value="n.metadata.name">{{ n.metadata.name }}</option>
        </select>
      </FormRow>
    </div>

    <!-- Cloud-Init -->
    <div v-else-if="step === 'cloudinit'" class="max-w-2xl space-y-3">
      <Notice v-if="model.source === 'iso'" kind="info">Installing from an ISO: Cloud-Init is not used.</Notice>
      <template v-else>
        <FormRow group label="Cloud-Init">
          <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.cloudInit" type="checkbox" class="accent-[var(--accent)]" /> Configure the guest on first boot (NoCloud drive)</label>
        </FormRow>
        <template v-if="model.cloudInit">
          <FormRow group label="Mode">
            <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1.5">
              <label class="flex min-h-6 items-center gap-2"><input v-model="model.ciRaw" type="radio" :name="`${uid}-mode`" :value="false" class="accent-[var(--accent)]" /> Simple</label>
              <label class="flex min-h-6 items-center gap-2"><input v-model="model.ciRaw" type="radio" :name="`${uid}-mode`" :value="true" class="accent-[var(--accent)]" /> Custom user data</label>
            </div>
          </FormRow>
          <template v-if="!model.ciRaw">
            <FormRow v-slot="field" label="User"><input v-bind="field" v-model.trim="model.ciUser" class="input" /></FormRow>
            <FormRow v-slot="field" label="Password" hint="Stored in a Secret next to the VM, not in the VM definition.">
              <input v-bind="field" v-model="model.ciPassword" type="password" class="input" autocomplete="new-password" />
            </FormRow>
            <FormRow v-slot="field" label="SSH public keys" hint="One per line.">
              <textarea v-bind="field" v-model="model.ciSshKeys" class="input mono h-20 resize-y" placeholder="ssh-ed25519 AAAA… you@host" spellcheck="false" />
            </FormRow>
            <FormRow v-slot="field" label="Hostname"><input v-bind="field" v-model.trim="model.ciHostname" class="input" :placeholder="model.name || 'defaults to the VM name'" /></FormRow>
            <FormRow v-slot="field" label="Packages" hint="Installed on first boot, separated by spaces."><input v-bind="field" v-model="model.ciPackages" class="input" placeholder="htop tmux" /></FormRow>
            <FormRow group label="Guest agent">
              <label class="flex min-h-6 items-center gap-2 pt-1.5"><input v-model="model.ciGuestAgent" type="checkbox" class="accent-[var(--accent)]" /> Install and start qemu-guest-agent</label>
            </FormRow>
          </template>
          <FormRow v-else v-slot="field" label="User data" wide :error="errorAt('userData')" hint="Stored in a Secret next to the VM.">
            <textarea v-bind="field" v-model="model.ciUserData" class="input mono h-64 resize-y" spellcheck="false" />
          </FormRow>
        </template>
      </template>
    </div>

    <!-- Confirm -->
    <div v-else-if="step === 'confirm'" class="grid h-full min-h-[420px] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div class="space-y-3">
        <Notice v-if="invalid.length" kind="error" title="Some steps need attention">
          <div v-for="id in invalid" :key="id">
            <button type="button" class="text-fg underline" @click="step = id">{{ steps.find((s) => s.id === id)?.title }}</button>: {{ texts(id).join('. ') }}
          </div>
        </Notice>
        <ScrollArea label="Summary">
          <table class="table-dense">
            <tbody>
              <tr v-for="[key, value] in summary" :key="key">
                <td class="w-32 text-fg-muted">{{ key }}</td>
                <td class="whitespace-normal break-all">{{ value }}</td>
              </tr>
            </tbody>
          </table>
        </ScrollArea>
        <label class="flex min-h-6 items-center gap-2"><input v-model="model.start" type="checkbox" class="accent-[var(--accent)]" /> Start after created</label>
        <div class="flex items-center gap-2">
          <button type="button" class="btn" :disabled="checking || creating || !!invalid.length" @click="validate"><Fa :icon="faCheck" /> Validate (dry run)</button>
        </div>
        <Notice v-if="validation" :kind="validation.ok ? 'info' : 'error'">{{ validation.message }}</Notice>
      </div>
      <div class="flex min-h-[360px] flex-col">
        <div class="mb-1 text-xs text-fg-muted">What will be created{{ yaml.includes(HIDDEN) ? ' (the password is hidden here)' : '' }}</div>
        <div class="min-h-0 flex-1"><YamlEditor label="YAML of the virtual machine" :model-value="yaml" readonly /></div>
      </div>
    </div>

    <template #finish>
      <button type="button" class="btn btn-primary" :disabled="creating || !!invalid.length" @click="submit"><Fa :icon="faCheck" /> Finish</button>
    </template>
  </WizardFrame>
</template>
