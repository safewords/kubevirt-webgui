<script setup lang="ts">
/**
 * Add a hard disk or CD/DVD drive.
 *
 * A new disk becomes a DataVolume template of the VM, so it is created with
 * the VM's definition and destroyed with it — the way a Proxmox disk belongs
 * to its guest. Into a running VM it is hot-plugged instead: a standalone
 * DataVolume attached with `addvolume`.
 */
import { computed, nextTick, reactive, ref, useId } from 'vue'
import { faHardDrive, faCompactDisc } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { gateway } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { useWatch } from '@/stores/watch'
import { useInventory } from '@/plugins/core/inventory'
import { openTaskLog } from '@/services/dialogs'
import { bytes, quantity } from '@/util/format'
import { useSaving } from './saving'
import { bootPlaceTaken, cdromBus, copy, disksOf, joinedName, nextName, validName, validSize, validWhole, volumeInfo, volumesOf } from './spec'
import { updateVm } from './update'

const props = defineProps<{ ctx: ObjectContext; cdrom?: boolean }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()
const formId = useId()

const spec = computed(() => props.ctx.object?.spec?.template?.spec)
const vmi = computed(() => props.ctx.related.vmi)
const running = computed(() => vmi.value?.status?.phase === 'Running')

const storageClasses = useWatch({ apiVersion: 'storage.k8s.io/v1', resource: 'storageclasses' })
const defaultClass = computed(() => storageClasses.items.value.find((sc) => sc.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true')?.metadata.name)

/** Names in use, those hot-plugged into the running instance included. */
const taken = computed(() => new Set([...disksOf(spec.value), ...volumesOf(spec.value), ...volumesOf(vmi.value?.spec)].map((d) => d.name)))

const form = reactive({
  source: props.cdrom ? 'existing' : 'blank',
  name: nextName(props.cdrom ? 'cdrom' : 'disk', [...taken.value]),
  size: '20Gi',
  storageClass: '',
  claim: '',
  bus: props.cdrom ? cdromBus(spec.value) : 'virtio',
  bootOrder: '' as number | '',
  hotplug: running.value && !props.cdrom,
})
const hotplugging = computed(() => running.value && form.hotplug && !props.cdrom)

/** The new disk, once it exists: attaching it can fail after that, and is then tried again with the same disk. */
const made = ref<string | null>(null)
const dvName = computed(() => joinedName(props.ctx.name, form.name))

const here = (o: KObject) => o.metadata.namespace === props.ctx.namespace
const nameUsed = computed(() => {
  const templates = inv.vms.filter(here).flatMap((vm) => vm.spec?.dataVolumeTemplates ?? [])
  return [...inv.pvcs.filter(here), ...inv.dataVolumes.filter(here), ...templates].some((o) => o.metadata.name === dvName.value)
})

/** The disks of the namespace this VM does not have, with the VMs that do. */
const claims = computed(() => {
  const users = new Map<string, Set<string>>()
  for (const machine of [...inv.vms, ...inv.vmis].filter(here)) {
    for (const volume of volumesOf(machine.spec?.template?.spec ?? machine.spec)) {
      const { claim } = volumeInfo(volume)
      if (claim) users.set(claim, (users.get(claim) ?? new Set()).add(machine.metadata.name))
    }
  }
  return inv.pvcs
    .filter((p) => here(p) && !users.get(p.metadata.name)?.has(props.ctx.name))
    .map((p) => {
      const facts = [bytes(quantity(p.status?.capacity?.storage ?? p.spec?.resources?.requests?.storage))]
      if (p.status?.phase !== 'Bound') facts.push(String(p.status?.phase ?? 'Pending'))
      const usedBy = [...(users.get(p.metadata.name) ?? [])]
      if (usedBy.length) facts.push(`used by ${usedBy.join(', ')}`)
      return { name: p.metadata.name, usedBy, label: `${p.metadata.name} (${facts.join(', ')})` }
    })
})
const sharedWith = computed(() => (form.source === 'existing' && claims.value.find((c) => c.name === form.claim)?.usedBy) || [])

const problems = computed(() => {
  const blank = form.source === 'blank'
  return {
    name: validName(form.name) ?? (taken.value.has(form.name) ? 'This VM has a disk or volume with that name' : !blank || made.value ? null : validName(dvName.value) ? 'Too long' : nameUsed.value ? `A disk named ${dvName.value} already exists. Choose another name` : null),
    size: blank ? validSize(form.size) : null,
    claim: blank || form.claim ? null : 'Choose a disk',
    bootOrder: hotplugging.value || form.bootOrder === '' ? null : (validWhole(form.bootOrder, 1) ?? bootPlaceTaken(spec.value, form.bootOrder)),
  }
})
const touched = ref(false)
const shown = computed(() => (touched.value ? problems.value : null))
const { busy, error, saving } = useSaving()

async function save() {
  touched.value = true
  if (Object.values(problems.value).some(Boolean)) {
    await nextTick()
    document.getElementById(formId)!.querySelector<HTMLElement>('[aria-invalid=true]')!.focus()
    return
  }
  if (await saving(hotplugging.value ? plug : define)) emit('close', true)
}

function newDisk() {
  const storage: Record<string, any> = { resources: { requests: { storage: form.size.trim() } } }
  if (form.storageClass) storage.storageClassName = form.storageClass
  return { metadata: { name: dvName.value }, spec: { source: { blank: {} }, storage } }
}

async function plug() {
  const { namespace, name } = props.ctx
  if (form.source === 'blank' && !made.value) {
    const { metadata, spec } = newDisk()
    const at = { apiVersion: 'cdi.kubevirt.io/v1beta1', resource: 'datavolumes', namespace }
    await k8s.create(at, { apiVersion: at.apiVersion, kind: 'DataVolume', metadata: { ...metadata, namespace }, spec })
    made.value = metadata.name
  }
  const dataVolume = form.source === 'blank'
  const { task } = await gateway.call<{ task: string }>('vm.volume.add', { namespace, name, volume: form.name, claim: dataVolume ? made.value : form.claim, dataVolume, bus: 'scsi' })
  openTaskLog(task)
}

const define = () =>
  updateVm(props.ctx, (vm) => {
    const current = vm.spec?.template?.spec
    const disks = copy(disksOf(current))
    const volumes = copy(volumesOf(current))
    if ([...disks, ...volumes].some((d) => d.name === form.name)) throw new Error(`Somebody else has just added ${form.name}. Choose another name.`)
    disks.push({
      name: form.name,
      [props.cdrom ? 'cdrom' : 'disk']: { bus: form.bus, ...(props.cdrom ? { readonly: true } : {}) },
      ...(form.bootOrder === '' ? {} : { bootOrder: form.bootOrder }),
    })
    volumes.push({ name: form.name, ...(form.source === 'blank' ? { dataVolume: { name: made.value ?? dvName.value } } : { persistentVolumeClaim: { claimName: form.claim } }) })
    return {
      spec: {
        template: { spec: { domain: { devices: { disks } }, volumes } },
        ...(form.source === 'blank' && !made.value ? { dataVolumeTemplates: [...(vm.spec?.dataVolumeTemplates ?? []), newDisk()] } : {}),
      },
    }
  })
</script>

<template>
  <Modal :title="cdrom ? 'Add CD/DVD drive' : 'Add hard disk'" :icon="cdrom ? faCompactDisc : faHardDrive" width="560px" :closable="!busy" @close="emit('close')">
    <form :id="formId" class="space-y-3" novalidate @submit.prevent="save">
      <div v-if="!cdrom" role="group" aria-label="Which disk" class="flex flex-wrap gap-1">
        <button v-for="[source, label] in [['blank', 'New blank disk'], ['existing', 'Existing disk']]" :key="source" type="button" class="btn btn-sm" :class="form.source === source ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="form.source === source" :disabled="!!made" @click="form.source = source">{{ label }}</button>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field v-slot="bind" label="Device name" :error="shown?.name">
          <input v-bind="bind" v-model="form.name" class="input mono" :disabled="!!made" autocomplete="off" spellcheck="false" />
        </Field>
        <Field v-if="hotplugging" v-slot="bind" label="Bus" hint="Hot-plugged disks use the SCSI bus.">
          <select v-bind="bind" class="input" disabled>
            <option>SCSI</option>
          </select>
        </Field>
        <Field v-else v-slot="bind" label="Bus">
          <select v-bind="bind" v-model="form.bus" class="input">
            <option v-if="!cdrom" value="virtio">VirtIO Block</option>
            <option value="scsi">SCSI</option>
            <option value="sata">SATA</option>
            <option v-if="!cdrom" value="usb">USB</option>
          </select>
        </Field>
        <template v-if="form.source === 'blank'">
          <Field v-slot="bind" label="Size" :error="shown?.size">
            <input v-bind="bind" v-model="form.size" class="input" placeholder="20Gi" :disabled="!!made" />
          </Field>
          <Field v-slot="bind" label="Storage class" :hint="storageClasses.error.value ? 'The storage classes could not be listed.' : null">
            <select v-bind="bind" v-model="form.storageClass" class="input" :disabled="!!made">
              <option value="">Default{{ defaultClass ? ` (${defaultClass})` : '' }}</option>
              <option v-for="sc in storageClasses.items.value" :key="sc.metadata.uid" :value="sc.metadata.name">{{ sc.metadata.name }} ({{ sc.provisioner }})</option>
            </select>
          </Field>
        </template>
        <Field v-else v-slot="bind" class="sm:col-span-2" :label="cdrom ? 'Image (an ISO imported into a disk)' : 'Disk'" :error="shown?.claim" :hint="claims.length ? null : `No other disks in ${ctx.namespace}. Import an ISO or image as a disk first.`">
          <select v-bind="bind" v-model="form.claim" class="input">
            <option value="" disabled>Choose…</option>
            <option v-for="claim in claims" :key="claim.name" :value="claim.name">{{ claim.label }}</option>
          </select>
        </Field>
        <Field v-if="!hotplugging" v-slot="bind" label="Boot order" :error="shown?.bootOrder">
          <input v-bind="bind" v-model.number="form.bootOrder" type="number" min="1" class="input" placeholder="not bootable" />
        </Field>
      </div>
      <Notice v-if="sharedWith.length && !cdrom" kind="warning">{{ sharedWith.join(', ') }} {{ sharedWith.length === 1 ? 'has' : 'have' }} this disk too. Two running VMs writing to one disk destroy what is on it, unless its file system is made for that.</Notice>
      <label v-if="running && !cdrom" class="flex items-start gap-2">
        <input v-model="form.hotplug" type="checkbox" class="mt-0.5 accent-[var(--accent)]" />
        <span>
          <span class="block">Hot-plug into the running VM</span>
          <span class="block text-xs text-fg-muted">Needs volume hotplug enabled in KubeVirt. Otherwise the disk is added to the definition and appears after a restart.</span>
        </span>
      </label>
      <Notice v-else-if="running" kind="info">The VM is running: the drive appears after its next restart.</Notice>
      <p v-if="made" class="break-words text-fg-muted">The disk <span class="mono">{{ made }}</span> was created, but it is not attached yet. Press Add to try again.</p>
      <p v-else-if="form.source === 'blank'" class="text-xs break-words text-fg-muted">
        Creates DataVolume <span class="mono">{{ dvName }}</span>{{ hotplugging ? '' : ', owned by the VM and removed with it' }}.
      </p>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </form>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="submit" :form="formId" class="btn btn-primary" :disabled="busy">{{ busy ? 'Adding…' : 'Add' }}</button>
    </template>
  </Modal>
</template>
