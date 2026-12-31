<script setup lang="ts">
import { useRouter } from 'vue-router'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { useInventory } from '@/plugins/core/inventory'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { age, bytes, cores, percent, quantity } from '@/util/format'
import { nodeReady, nodeRoles, schedulableForVms } from '@/util/kubevirt'
import { routeTo } from '@/util/nav'
import { createdAt, share, useClusterWatch, useNodeUsage } from './helpers'
import LoadState from './LoadState.vue'

defineProps<{ ctx: ObjectContext }>()
const inv = useInventory()
const router = useRouter()

// The inventory has the nodes too; this says why there are none.
const nodes = useClusterWatch(() => 'v1', '', 'nodes')
const { usage, error: usageError, retry: retryUsage } = useNodeUsage()
const used = (n: KObject, what: 'cpu' | 'memory') => share(usage.value[n.metadata.name]?.[what], quantity(n.status?.allocatable?.[what]))

function status(n: KObject) {
  if (!nodeReady(n)) return 'offline'
  return n.spec?.unschedulable ? 'maintenance' : 'online'
}

const columns: Column<KObject>[] = [
  { key: 'name', label: 'Name', value: (n) => n.metadata.name },
  { key: 'status', label: 'Status', value: status },
  { key: 'roles', label: 'Roles', value: (n) => nodeRoles(n).join(', ') || 'worker' },
  { key: 'virt', label: 'Runs VMs', value: (n) => (schedulableForVms(n) ? 'yes' : 'no') },
  { key: 'guests', label: 'Guests', align: 'right', value: (n) => inv.vmis.filter((v) => v.status?.nodeName === n.metadata.name).length },
  { key: 'cpu', label: 'CPU usage', align: 'right', value: (n) => used(n, 'cpu') },
  { key: 'cpuCap', label: 'CPUs', align: 'right', value: (n) => quantity(n.status?.allocatable?.cpu) },
  { key: 'memory', label: 'Memory usage', align: 'right', value: (n) => used(n, 'memory') },
  { key: 'memCap', label: 'Memory', align: 'right', value: (n) => quantity(n.status?.allocatable?.memory) },
  { key: 'address', label: 'Address', value: (n) => n.status?.addresses?.find((a: any) => a.type === 'InternalIP')?.address ?? '' },
  { key: 'kubelet', label: 'Kubelet', value: (n) => n.status?.nodeInfo?.kubeletVersion },
  { key: 'kernel', label: 'Kernel', value: (n) => n.status?.nodeInfo?.kernelVersion },
  { key: 'age', label: 'Age', value: createdAt },
]

function barClass(value: number) {
  return value > 0.9 ? 'bg-bad' : value > 0.75 ? 'bg-warn' : 'bg-accent'
}
</script>

<template>
  <div class="space-y-3 p-3">
    <LoadState what="the nodes" :from="nodes" />
    <LoadError v-if="usageError" what="the usage of the nodes" :error="usageError" @retry="retryUsage" />
    <DataTable
      v-if="!nodes.missing.value"
      label="Nodes"
      :columns="columns"
      :rows="inv.nodes"
      :row-key="(n) => n.metadata.uid"
      filterable
      filter-placeholder="Filter nodes"
      :default-sort="{ key: 'name', dir: 'asc' }"
      :loading="nodes.loading.value"
      empty-text="No nodes"
      @activate="(n) => router.push(routeTo({ kind: 'node', name: n.metadata.name }))"
    >
      <template #cell-status="{ value }">
        <span :class="value === 'online' ? 'text-ok' : value === 'maintenance' ? 'text-warn' : 'text-bad'">{{ value }}</span>
      </template>
      <template #cell-virt="{ value }">
        <span :class="value === 'yes' ? 'text-ok' : 'text-fg-subtle'">{{ value }}</span>
      </template>
      <template #cell-cpu="{ value }">
        <span class="inline-flex items-center gap-2">
          <span v-if="value !== null" class="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3">
            <span class="block h-full rounded-full" :class="barClass(value as number)" :style="{ width: `${Math.min(100, (value as number) * 100)}%` }" />
          </span>
          {{ percent(value as number | null) }}
        </span>
      </template>
      <template #cell-memory="{ value }">
        <span class="inline-flex items-center gap-2">
          <span v-if="value !== null" class="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3">
            <span class="block h-full rounded-full" :class="barClass(value as number)" :style="{ width: `${Math.min(100, (value as number) * 100)}%` }" />
          </span>
          {{ percent(value as number | null) }}
        </span>
      </template>
      <template #cell-cpuCap="{ value }">{{ cores(value as number) }}</template>
      <template #cell-memCap="{ value }">{{ bytes(value as number) }}</template>
      <template #cell-address="{ value }"><span class="mono">{{ value }}</span></template>
      <template #cell-kernel="{ value }"><span class="mono text-fg-muted">{{ value }}</span></template>
      <template #cell-age="{ value }">{{ age(value as number) }}</template>
    </DataTable>
  </div>
</template>
