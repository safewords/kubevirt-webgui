<script setup lang="ts">
/** Choose a device and a VM, and claim the one for the other. */
import { computed, ref } from 'vue'
import { faUsb } from '@fortawesome/free-brands-svg-icons'
import Field from '@/components/ui/Field.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import type { KObject } from '@/api/types'
import { gateway, errorMessage } from '@/api/gateway'
import { useInventory } from '@/plugins/core/inventory'
import { openTaskLog } from '@/services/dialogs'
import { isDnsLabel } from '@/util/format'
import { canAttach, deviceLabel, followable, useUsb } from './store'

const props = defineProps<{ device?: KObject | null; namespace?: string; vm?: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()
const usb = useUsb()

const deviceName = ref(props.device?.metadata.name ?? '')
const target = ref(props.namespace && props.vm ? `${props.namespace}/${props.vm}` : '')
const claim = ref('')
const follow = ref(true)
const busy = ref(false)
const error = ref<string | null>(null)

const available = computed(() => usb.devices.filter((d) => !d.status?.attachedTo || d.metadata.name === deviceName.value))
const device = computed(() => usb.devices.find((d) => d.metadata.name === deviceName.value) ?? props.device ?? null)
/** What became of the chosen device while the dialog was open. */
const deviceProblem = computed(() => {
  if (!deviceName.value || !usb.devicesSynced || usb.devicesError) return null
  const live = usb.devices.find((d) => d.metadata.name === deviceName.value)
  if (!live) return `${deviceName.value} is no longer in the cluster. Choose another device.`
  const holder = live.status?.attachedTo
  if (holder) return `This device is now attached to ${holder.namespace}/${holder.vmName}. Choose another device.`
  if (live.status?.phase === 'Unplugged') return 'This device is unplugged. Plug it in, or choose another one.'
  if (live.status?.phase !== 'Available') return 'Its node has stopped reporting this device. Choose another one, or wait for the node.'
  return null
})
const vms = computed(() => inv.vms.map((v) => `${v.metadata.namespace}/${v.metadata.name}`))
const canFollow = computed(() => followable(device.value))
const targetVm = computed(() => {
  const [ns, name] = target.value.split('/')
  return inv.vms.find((v) => v.metadata.namespace === ns && v.metadata.name === name) ?? null
})
const targetProblem = computed(() => {
  const namespace = target.value.split('/')[0]
  return namespace && !canAttach(namespace) ? `You may not attach devices to machines in ${namespace}.` : null
})
const passthrough = computed(() => !!targetVm.value?.spec?.template?.spec?.domain?.devices?.clientPassthrough)
const claimProblem = computed(() => (claim.value.trim() && !isDnsLabel(claim.value.trim()) ? 'Lower case letters, digits and dashes, 63 at most.' : null))
const vmNode = computed(() => (targetVm.value ? inv.vmiFor(targetVm.value)?.status?.nodeName : null))

function choice({ status, ...d }: KObject): string {
  const where = [status?.node ?? 'no node', status?.portPath && `port ${status.portPath}`].filter(Boolean).join(' ')
  return `${deviceLabel(d)}, ${where}${status?.phase === 'Available' ? '' : ` (${status?.phase ?? 'not reported'})`}`
}

async function save() {
  const [namespace, vm] = target.value.split('/')
  error.value = null
  busy.value = true
  try {
    const result = await gateway.call<{ task: string }>('usb.attach', {
      namespace,
      vm,
      device: deviceName.value,
      claim: claim.value.trim() || undefined,
      follow: follow.value && canFollow.value,
    })
    openTaskLog(result.task)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="Attach USB device" :icon="faUsb" width="540px" @close="emit('close')">
    <div class="space-y-3">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <LoadError v-if="usb.devicesError" what="the USB devices" :error="usb.devicesError" @retry="usb.retryDevices" />
      <Field v-slot="field" label="Device" :error="deviceProblem">
        <select v-bind="field" v-model="deviceName" class="input">
          <option value="" disabled>choose a device</option>
          <option v-for="d in available" :key="d.metadata.uid" :value="d.metadata.name" :disabled="d.status?.phase !== 'Available'">{{ choice(d) }}</option>
        </select>
      </Field>
      <Field v-slot="field" label="Virtual machine" :error="targetProblem">
        <select v-bind="field" v-model="target" class="input">
          <option value="" disabled>choose a VM</option>
          <option v-for="v in vms" :key="v" :value="v">{{ v }}</option>
        </select>
      </Field>
      <Notice v-if="targetVm && !passthrough" kind="warning">
        USB redirection is off for {{ targetVm.metadata.name }}. The device stays reserved for it, and attaches once redirection is on. The machine's USB Devices panel turns it on.
      </Notice>
      <Field v-slot="field" label="Claim name (optional)" :error="claimProblem">
        <input v-bind="field" v-model="claim" class="input mono" placeholder="generated from the VM and device" />
      </Field>
      <label class="flex items-start gap-2">
        <input v-model="follow" type="checkbox" class="mt-0.5 accent-[var(--accent)]" :disabled="!canFollow" />
        <span>
          Follow the device by serial number
          <span class="block text-xs text-fg-muted">{{ canFollow ? 'Re-attaches it wherever it is plugged in, on any node.' : 'This device has no usable serial; it is pinned by name.' }}</span>
        </span>
      </label>
      <Notice v-if="device && vmNode && device.status?.node && device.status.node !== vmNode" kind="info">
        The device is on {{ device.status.node }} and {{ targetVm!.metadata.name }} runs on {{ vmNode }}: USB traffic is forwarded over the pod network (unencrypted).
      </Notice>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !deviceName || !!deviceProblem || !target || !!targetProblem || !!claimProblem" @click="save">Attach</button>
    </template>
  </Modal>
</template>
