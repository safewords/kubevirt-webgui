<script setup lang="ts">
/** Every event in the namespace, newest first. */
import { computed, ref } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { useWatch } from '@/stores/watch'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { age, dateTime } from '@/util/format'

const props = defineProps<{ ctx: ObjectContext }>()
const events = useWatch(() => ({ apiVersion: 'v1', resource: 'events', namespace: props.ctx.name }))
const warningsOnly = ref(false)

const rows = computed(() => events.items.value.filter((e) => !warningsOnly.value || e.type === 'Warning'))
/** Newer components count repeats in a series and leave `lastTimestamp` empty. */
const seen = (e: KObject) => Date.parse(e.lastTimestamp ?? e.series?.lastObservedTime ?? e.eventTime ?? e.metadata.creationTimestamp ?? '') || 0

const columns: Column<KObject>[] = [
  { key: 'time', label: 'Last seen', value: seen },
  { key: 'type', label: 'Type', value: (e) => e.type },
  { key: 'reason', label: 'Reason', value: (e) => e.reason },
  { key: 'object', label: 'Object', value: (e) => [e.involvedObject?.kind, e.involvedObject?.name].filter(Boolean).join('/') || undefined },
  { key: 'message', label: 'Message', value: (e) => e.message },
  { key: 'count', label: 'Count', align: 'right', value: (e) => e.count ?? e.series?.count ?? 1 },
]
</script>

<template>
  <div class="space-y-2 p-3">
    <h2 class="panel-title">Events in {{ ctx.name }}</h2>
    <LoadError v-if="events.error.value" what="the events" :error="events.error.value" @retry="events.retry" />
    <DataTable
      v-else
      :label="`Events in ${ctx.name}`"
      :columns="columns"
      :rows="rows"
      :row-key="(e) => e.metadata.uid"
      filterable
      :loading="!events.synced.value"
      :default-sort="{ key: 'time', dir: 'desc' }"
      :empty-text="warningsOnly ? 'No recent warnings' : 'No recent events (Kubernetes keeps them for about an hour)'"
    >
      <template #toolbar>
        <label class="flex items-center gap-1.5 text-fg-muted"><input v-model="warningsOnly" type="checkbox" class="accent-[var(--accent)]" /> Warnings only</label>
      </template>
      <template #cell-time="{ value }"><span class="tabular-nums" :title="dateTime(value as number)">{{ value ? `${age(value as number)} ago` : '—' }}</span></template>
      <template #cell-type="{ value }"><span :class="value === 'Warning' ? 'text-warn' : 'text-fg-muted'">{{ value }}</span></template>
      <template #cell-object="{ value }"><span class="text-fg-muted">{{ value ?? '—' }}</span></template>
      <template #cell-message="{ value }"><span class="block max-w-[640px] truncate" :title="value as string">{{ value }}</span></template>
    </DataTable>
  </div>
</template>
