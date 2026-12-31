<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { faArrowRightArrowLeft, faBan } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { gateway } from '@/api/gateway'
import { useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { confirm, openDialog, run } from '@/services/dialogs'
import { dateTime, duration } from '@/util/format'
import { condition, vmState } from '@/util/kubevirt'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import MigrateDialog from './MigrateDialog.vue'
import MigrationProgress from '@/components/common/MigrationProgress.vue'
import { held } from './update'

const props = defineProps<{ ctx: ObjectContext }>()

const migrations = useWatch(() => ({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachineinstancemigrations', namespace: props.ctx.namespace }))
const mine = computed(() => migrations.items.value.filter((m) => m.spec?.vmiName === props.ctx.name))

const phase = (m: KObject): string => m.status?.phase ?? 'Pending'
const isOver = (m: KObject) => ['Succeeded', 'Failed'].includes(phase(m))
/** KubeVirt lets a VM have one at a time. */
const active = computed(() => mine.value.find((m) => !isOver(m)))

const vmi = computed(() => props.ctx.related.vmi)
const state = computed(() => vmi.value?.status?.migrationState)
const moving = computed(() => !!state.value && !state.value.completed && !state.value.failed)

const allowed = (verb: string) => can({ verb, group: 'kubevirt.io', resource: 'virtualmachineinstancemigrations', namespace: props.ctx.namespace }) === true
const mayMigrate = computed(() => allowed('create'))
const mayCancel = computed(() => allowed('delete'))
/** Why it cannot be moved now. */
const blocked = computed(() => {
  if (active.value || moving.value) return null
  const now = vmState(props.ctx.object, vmi.value)
  if (now !== 'running') return `Only a running VM can be migrated, and ${props.ctx.name} is ${now}.`
  return condition(vmi.value, 'LiveMigratable')?.status === 'False' ? 'KubeVirt reports this VM is not live-migratable.' : null
})
const canMigrate = computed(() => mayMigrate.value && !active.value && vmState(props.ctx.object, vmi.value) === 'running')

// The duration of a running migration ticks.
const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(timer))

const started = (m: KObject) => Date.parse(m.status?.migrationState?.startTimestamp ?? m.metadata.creationTimestamp ?? '') || 0
/** How long it took. Unknown for one that failed before it got going, which has no end of its own. */
function took(m: KObject): number | null {
  const { migrationState, phaseTransitionTimestamps = [] } = m.status ?? {}
  const end = migrationState?.endTimestamp ?? phaseTransitionTimestamps.find((t: any) => t.phase === phase(m))?.phaseTransitionTimestamp
  if (!isOver(m)) return Math.max(0, now.value - started(m))
  return end ? Date.parse(end) - started(m) : null
}

const columns: Column<KObject>[] = [
  { key: 'started', label: 'Started', value: started },
  { key: 'phase', label: 'Phase', value: phase },
  { key: 'route', label: 'Source → target', value: (m) => `${m.status?.migrationState?.sourceNode ?? '?'} → ${m.status?.migrationState?.targetNode ?? '?'}` },
  { key: 'duration', label: 'Duration', align: 'right', value: took },
  { key: 'mode', label: 'Mode', value: (m) => m.status?.migrationState?.mode ?? '' },
  { key: 'result', label: 'Result', value: (m) => m.status?.migrationState?.failureReason ?? (phase(m) === 'Succeeded' ? 'OK' : '') },
  { key: 'name', label: 'Migration', value: (m) => m.metadata.name },
]

async function cancel() {
  const { namespace, name } = props.ctx
  const migration = active.value!
  const ok = await confirm({ title: `Stop migrating ${name}`, message: `${name} keeps running on ${vmi.value?.status?.nodeName ?? 'its current node'}. The copy on the other node is thrown away.`, confirmText: 'Stop migrating', danger: true })
  if (ok) await run(`Stop migrating ${name}`, () => gateway.call('vm.migrate.cancel', { namespace, migration: migration.metadata.name }))
}
</script>

<template>
  <div class="space-y-4 p-3">
    <Notice v-if="moving" kind="info" title="Migration in progress">
      <div class="mb-1.5">Started {{ dateTime(state.startTimestamp) }}</div>
      <MigrationProgress :namespace="ctx.namespace!" :name="ctx.name" />
    </Notice>
    <Notice v-else-if="active" kind="info" title="Migration waiting to start">{{ ctx.name }} stays where it is until a node has room for it ({{ phase(active) }}).</Notice>
    <Notice v-else-if="state?.failed" kind="warning" title="The last migration failed">{{ state.failureReason ?? 'No reason reported' }}</Notice>
    <LoadError v-if="migrations.error.value" what="the migrations" :error="migrations.error.value" @retry="migrations.retry" />

    <DataTable
      :label="`Migrations of ${ctx.name}`"
      :columns="columns"
      :rows="mine"
      :row-key="(m) => m.metadata.uid"
      :loading="!migrations.synced.value"
      :default-sort="{ key: 'started', dir: 'desc' }"
      :empty-text="migrations.error.value ? 'Not loaded' : 'This VM has not been migrated (migration objects are cleaned up after a while)'"
    >
      <template #toolbar>
        <button type="button" class="btn btn-primary" :disabled="!canMigrate" @click="openDialog(MigrateDialog, { ctx: held(ctx) })"><Fa :icon="faArrowRightArrowLeft" /> Migrate</button>
        <button type="button" class="btn" :disabled="!active || !mayCancel" @click="cancel"><Fa :icon="faBan" /> Stop migrating</button>
        <span v-if="mayMigrate && blocked" class="text-xs text-fg-muted">{{ blocked }}</span>
      </template>
      <template #cell-started="{ row }">{{ dateTime(started(row)) }}</template>
      <template #cell-phase="{ value }">
        <span :class="value === 'Succeeded' ? 'text-ok' : value === 'Failed' ? 'text-bad' : 'text-info'">{{ value }}</span>
      </template>
      <template #cell-duration="{ value }">{{ value === null ? '—' : duration(value as number) }}</template>
      <template #cell-result="{ value }"><span class="text-fg-muted">{{ value }}</span></template>
      <template #cell-name="{ value }"><span class="mono text-fg-muted">{{ value }}</span></template>
    </DataTable>
  </div>
</template>
