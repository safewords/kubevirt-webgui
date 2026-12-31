<script setup lang="ts">
import { computed } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import type { TaskInfo } from '@/api/types'
import EventsTable from '@/components/common/EventsTable.vue'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import { useInventory } from '@/plugins/core/inventory'
import { useTasks } from '@/stores/tasks'
import { useWatch } from '@/stores/watch'
import { openTaskLog } from '@/services/dialogs'
import { dateTime } from '@/util/format'
import { volumeInfo, volumesOf } from './spec'

const props = defineProps<{ ctx: ObjectContext }>()
const inv = useInventory()
const tasks = useTasks()
const history = computed(() => tasks.forTarget('VirtualMachine', props.ctx.namespace, props.ctx.name))

const columns: Column<TaskInfo>[] = [
  { key: 'startedAt', label: 'Start time', width: '11rem' },
  { key: 'endedAt', label: 'End time', width: '11rem' },
  { key: 'description', label: 'Description' },
  { key: 'user', label: 'User', width: '14rem', class: 'text-fg-muted' },
  { key: 'status', label: 'Status', value: (t) => (t.status === 'ok' ? 'OK' : (t.message ?? t.status)) },
]

/**
 * What belongs to this VM: itself, its disks, and what is named after it, such
 * as its pod and its migrations. `web-1-db-x` belongs to `web-1-db` when there
 * is one, not to `web-1`.
 */
const events = useWatch(() => ({ apiVersion: 'v1', resource: 'events', namespace: props.ctx.namespace }))
const objects = computed(() => {
  const { name, namespace, object, related } = props.ctx
  const disks = new Set([...volumesOf(object?.spec?.template?.spec), ...volumesOf(related.vmi?.spec)].map((v) => volumeInfo(v).claim))
  const others = inv.vms.filter((vm) => vm.metadata.namespace === namespace && vm.metadata.name.startsWith(`${name}-`)).map((vm) => vm.metadata.name)
  const isOf = (made: string, vm: string) => made === vm || made.startsWith(`${vm}-`)
  const names = new Set<string>([name])
  for (const event of events.items.value) {
    const involved: string = event.involvedObject?.name ?? ''
    const made = involved.replace(/^virt-launcher-/, '')
    if (disks.has(involved) || (isOf(made, name) && !others.some((vm) => isOf(made, vm)))) names.add(involved)
  }
  return [...names].map((n) => ({ name: n }))
})
</script>

<template>
  <div class="space-y-4 p-3">
    <section>
      <h2 class="panel-title mb-2">Task history</h2>
      <DataTable label="Task history" :columns="columns" :rows="history" :row-key="(t) => t.id" empty-text="No tasks for this VM in this server's memory" @activate="(t) => openTaskLog(t.id)">
        <template #cell-startedAt="{ row }"><span class="sr-only">Log of the task started </span>{{ dateTime(row.startedAt) }}</template>
        <template #cell-endedAt="{ row }">{{ row.endedAt ? dateTime(row.endedAt) : '' }}</template>
        <template #cell-status="{ row, value }"><span class="whitespace-normal" :class="row.status === 'ok' ? 'text-ok' : row.status === 'error' ? 'text-bad' : 'text-fg-muted'">{{ value }}</span></template>
      </DataTable>
    </section>
    <section>
      <h2 class="panel-title mb-2">Kubernetes events</h2>
      <EventsTable :namespace="ctx.namespace" :objects="objects" />
    </section>
  </div>
</template>
