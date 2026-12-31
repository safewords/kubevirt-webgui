<script setup lang="ts">
import { computed } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import LoadError from '@/components/ui/LoadError.vue'
import UsbDevicesTable from './UsbDevicesTable.vue'
import { useUsb } from './store'

const props = defineProps<{ ctx: ObjectContext }>()
const usb = useUsb()
const devices = computed(() => usb.devices.filter((d) => d.status?.node === props.ctx.name))
const claimsHere = computed(() => usb.claims.filter((c) => c.status?.connection?.node === props.ctx.name && c.status.sourceNode !== props.ctx.name))
</script>

<template>
  <div class="space-y-3 p-3">
    <h2 class="panel-title">USB devices plugged into {{ ctx.name }}</h2>
    <LoadError v-if="usb.devicesError" what="the USB devices" :error="usb.devicesError" @retry="usb.retryDevices" />
    <UsbDevicesTable v-else :devices="devices" :show-node="false" :loading="!usb.devicesSynced" />
    <p v-if="claimsHere.length" class="text-fg-muted">
      Guests on this node also receive {{ claimsHere.length }} device{{ claimsHere.length === 1 ? '' : 's' }} forwarded from other nodes:
      <span v-for="c in claimsHere" :key="c.metadata.uid" class="chip ml-1">{{ c.status?.deviceName }} → {{ c.spec?.vmName }}</span>
    </p>
  </div>
</template>
