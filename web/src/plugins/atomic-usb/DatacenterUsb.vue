<script setup lang="ts">
import { computed } from 'vue'
import { faPlus, faLinkSlash } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { openDialog } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { duration } from '@/util/format'
import { routeTo } from '@/util/nav'
import AttachUsbDialog from './AttachUsbDialog.vue'
import UsbDevicesTable from './UsbDevicesTable.vue'
import { canAttachSomewhere, canDetach, detachClaim, useUsb } from './store'

defineProps<{ ctx: ObjectContext }>()
const usb = useUsb()

/** Leased is as far as a claim for a program outside KubeVirt goes. */
const settled = (phase: unknown) => phase === 'Attached' || phase === 'Leased'

const summary = computed(() => {
  const nodes = new Set(usb.devices.map((d) => d.status?.node).filter(Boolean))
  return {
    total: usb.devices.length,
    available: usb.devices.filter((d) => d.status?.phase === 'Available').length,
    attached: usb.devices.filter((d) => d.status?.attachedTo).length,
    nodes: nodes.size,
    pending: usb.claims.filter((c) => !settled(c.status?.phase)).length,
  }
})

const claimColumns: Column<KObject>[] = [
  { key: 'name', label: 'Claim', value: (c) => `${c.metadata.namespace}/${c.metadata.name}` },
  { key: 'vm', label: 'VM', value: (c) => c.spec?.vmName || c.spec?.external?.consumer },
  { key: 'phase', label: 'Phase', value: (c) => c.status?.phase ?? 'Pending' },
  { key: 'device', label: 'Device', value: (c) => c.status?.deviceName ?? '' },
  { key: 'selector', label: 'Selector', value: (c) => Object.entries(c.spec?.selector ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' ') },
  { key: 'route', label: 'Path', value: (c) => (c.status?.sourceNode ? `${c.status.sourceNode} → ${c.status.connection?.node ?? '?'}` : '') },
  { key: 'connection', label: 'Connection', value: (c) => c.status?.connection?.state ?? '' },
  { key: 'age', label: 'Age', value: (c) => Date.now() - Date.parse(c.metadata.creationTimestamp!) },
]
</script>

<template>
  <div class="space-y-4 p-3">
    <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <div class="card p-3"><div class="text-fg-muted">Devices</div><div class="text-xl font-semibold tabular-nums">{{ summary.total }}</div></div>
      <div class="card p-3"><div class="text-fg-muted">Available</div><div class="text-xl font-semibold tabular-nums text-ok">{{ summary.available }}</div></div>
      <div class="card p-3"><div class="text-fg-muted">Attached</div><div class="text-xl font-semibold tabular-nums">{{ summary.attached }}</div></div>
      <div class="card p-3"><div class="text-fg-muted">Nodes with devices</div><div class="text-xl font-semibold tabular-nums">{{ summary.nodes }}</div></div>
      <div class="card p-3"><div class="text-fg-muted">Claims waiting</div><div class="text-xl font-semibold tabular-nums" :class="summary.pending ? 'text-warn' : ''">{{ summary.pending }}</div></div>
    </div>

    <section>
      <div class="mb-2 flex items-center gap-2">
        <h2 class="panel-title">USB devices</h2>
        <button type="button" class="btn btn-sm btn-primary ml-auto" :disabled="!canAttachSomewhere()" @click="openDialog(AttachUsbDialog, {})"><Fa :icon="faPlus" /> Attach device to VM</button>
      </div>
      <LoadError v-if="usb.devicesError" what="the USB devices" :error="usb.devicesError" @retry="usb.retryDevices" />
      <UsbDevicesTable v-else :devices="usb.devices" :loading="!usb.devicesSynced" />
    </section>

    <section>
      <h2 class="panel-title mb-2">Claims</h2>
      <LoadError v-if="usb.claimsError" what="the USB claims" :error="usb.claimsError" @retry="usb.retryClaims" />
      <DataTable v-else label="USB claims" :columns="claimColumns" :rows="usb.claims" :row-key="(c) => c.metadata.uid" filterable :loading="!usb.claimsSynced" empty-text="No UsbDeviceClaims">
        <template #cell-vm="{ row, value }">
          <RouterLink v-if="row.spec?.vmName" class="text-accent hover:underline" :to="routeTo({ kind: 'vm', name: value as string, namespace: row.metadata.namespace }, 'usb')" @click.stop>{{ value }}</RouterLink>
          <template v-else>{{ value ?? '—' }}</template>
        </template>
        <template #cell-phase="{ row, value }">
          <span :class="settled(value) ? 'text-ok' : 'text-warn'" :title="row.status?.message">{{ value }}</span>
        </template>
        <template #cell-age="{ row, value }">
          <span class="flex items-center gap-2">
            <span class="text-fg-muted">{{ duration(value as number) }}</span>
            <button type="button" class="btn btn-sm btn-ghost ml-auto text-bad" :disabled="!canDetach(row.metadata.namespace)" @click.stop="detachClaim(row)"><Fa :icon="faLinkSlash" /> Detach</button>
          </span>
        </template>
      </DataTable>
    </section>
    <p class="text-xs text-fg-muted">atomic-usb forwards USB over the pod network without encryption, and anyone who may create a UsbDeviceClaim can take any device on any node. Grant <span class="mono">usbdeviceclaims</span> carefully.</p>
  </div>
</template>
