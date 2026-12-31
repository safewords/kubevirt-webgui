<script setup lang="ts">
/**
 * Add a disk to a VM: hot-plugged into a running guest, or written into the
 * definition of a stopped one.
 */
import { computed, ref, watch } from 'vue'
import { faLink } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import type { KObject } from '@/api/types'
import { gateway, errorMessage } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { useInventory } from '@/plugins/core/inventory'
import { isDnsLabel, toDnsLabel } from '@/util/format'
import { openTaskLog, toast } from '@/services/dialogs'
import { cdromBus } from '@/plugins/core/vm/spec'
import { vmsUsing } from './helpers'

const props = defineProps<{ pvc: KObject; dataVolume?: KObject | null; vm?: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()

const namespace = props.pvc.metadata.namespace!
const vms = computed(() => inv.vms.filter((v) => v.metadata.namespace === namespace))
const vmName = ref(props.vm ?? '')
const vm = computed(() => vms.value.find((v) => v.metadata.name === vmName.value) ?? null)
const running = computed(() => (vm.value ? inv.vmiFor(vm.value)?.status?.phase === 'Running' : false))
const volume = ref(toDnsLabel(props.pvc.metadata.name))
const bus = ref('virtio')
const cdrom = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)

// A running guest takes new disks on the SCSI bus only.
watch(running, (r) => {
  bus.value = r ? 'scsi' : 'virtio'
  if (r) cdrom.value = false
}, { immediate: true })

const usedBy = computed(() => vmsUsing(namespace, props.pvc.metadata.name))
const others = computed(() => usedBy.value.filter((v) => v.metadata.name !== vmName.value))
const vmError = computed(() => (usedBy.value.some((v) => v.metadata.name === vmName.value) ? `${vmName.value} already has this disk.` : null))
const volumeError = computed(() => {
  if (!isDnsLabel(volume.value)) return 'Lowercase letters, digits and dashes; up to 63 characters.'
  return (vm.value?.spec?.template?.spec?.volumes ?? []).some((v: any) => v.name === volume.value) ? `The VM already has a device called ${volume.value}.` : null
})
const accessModes = computed<string[]>(() => props.pvc.spec?.accessModes ?? [])

async function save() {
  if (!vm.value || busy.value) return
  error.value = null
  busy.value = true
  try {
    if (running.value) {
      const result = await gateway.call<{ task: string }>('vm.volume.add', {
        namespace,
        name: vm.value.metadata.name,
        volume: volume.value,
        claim: props.pvc.metadata.name,
        bus: 'scsi',
        dataVolume: !!props.dataVolume,
      })
      openTaskLog(result.task)
    } else {
      const spec = vm.value.spec?.template?.spec ?? {}
      const volumes = [...(spec.volumes ?? [])]
      const disks = [...(spec.domain?.devices?.disks ?? [])]
      volumes.push(props.dataVolume ? { name: volume.value, dataVolume: { name: props.pvc.metadata.name } } : { name: volume.value, persistentVolumeClaim: { claimName: props.pvc.metadata.name } })
      disks.push(cdrom.value ? { name: volume.value, cdrom: { bus: bus.value === 'virtio' ? cdromBus(spec) : bus.value } } : { name: volume.value, disk: { bus: bus.value } })
      await k8s.patch(
        { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace, name: vm.value.metadata.name },
        {
          // The resource version makes this fail rather than drop a concurrent change.
          metadata: { resourceVersion: vm.value.metadata.resourceVersion },
          spec: { template: { spec: { volumes, domain: { devices: { disks } } } } },
        },
      )
      toast('success', 'Disk attached', `${props.pvc.metadata.name} → ${vm.value.metadata.name} as ${volume.value}`)
    }
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="`Attach ${pvc.metadata.name} to a VM`" :icon="faLink" width="520px" :closable="!busy" @close="emit('close')">
    <div class="space-y-3">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <Field v-slot="field" :label="`Virtual machine in ${namespace}`" :error="vmError" :hint="vms.length ? null : 'There are no VMs in this namespace.'">
        <select v-bind="field" v-model="vmName" class="input">
          <option value="" disabled>Choose a VM</option>
          <option v-for="v in vms" :key="v.metadata.uid" :value="v.metadata.name">{{ v.metadata.name }}{{ inv.vmiFor(v)?.status?.phase === 'Running' ? ' (running)' : '' }}</option>
        </select>
      </Field>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field v-slot="field" label="Device name" :error="volumeError">
          <input v-bind="field" v-model.trim="volume" class="input mono" spellcheck="false" />
        </Field>
        <Field v-slot="field" label="Bus">
          <select v-bind="field" v-model="bus" class="input" :disabled="running">
            <option value="virtio">VirtIO</option>
            <option value="scsi">SCSI</option>
            <option value="sata">SATA</option>
          </select>
        </Field>
      </div>
      <label v-if="!running" class="flex min-h-6 items-center gap-2"><input v-model="cdrom" type="checkbox" class="accent-[var(--accent)]" /> Attach as CD/DVD drive (for ISO images)</label>
      <Notice v-if="running" kind="info">The VM is running: the disk is hot-plugged on the SCSI bus and kept in the VM's definition.</Notice>
      <Notice v-if="others.length && !accessModes.includes('ReadWriteMany')" kind="warning">
        Already used by {{ others.map((v) => v.metadata.name).join(', ') }}, and the claim is not ReadWriteMany: two VMs cannot run with it at the same time.
      </Notice>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !vm || !!vmError || !!volumeError" @click="save">{{ running ? 'Hotplug' : 'Attach' }}</button>
    </template>
  </Modal>
</template>
