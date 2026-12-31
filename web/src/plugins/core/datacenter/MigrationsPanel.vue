<script setup lang="ts">
/** Live migrations cluster-wide, and the policies that tune them. */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { faArrowRightArrowLeft, faBan, faEye, faPlus, faPenToSquare, faTrash, faScaleBalanced, faBroom } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { errorMessage, gateway, isRpcError } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { confirm, openDialog, run, toast } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import { dateTime, duration } from '@/util/format'
import { routeTo } from '@/util/nav'
import { plural, useClusterWatch, useNow, useScopedWatch } from './helpers'
import LoadState from './LoadState.vue'
import YamlDialog from './YamlDialog.vue'
import MigrationProgress from '@/components/common/MigrationProgress.vue'

defineProps<{ ctx: ObjectContext }>()
const cluster = useCluster()
const router = useRouter()

// Durations of running migrations tick.
const now = useNow(1000)

const KIND = { group: 'kubevirt.io', resource: 'virtualmachineinstancemigrations' }
const watched = useScopedWatch(() => (cluster.has('kubevirt.io/v1/virtualmachineinstancemigrations') ? 'kubevirt.io/v1' : null), KIND.group, KIND.resource)

/** A new migration's phase is empty until its controller has seen it. */
const phaseOf = (m: KObject): string => m.status?.phase || 'Pending'
// Only these are over. A phase a newer KubeVirt adds must never count as history to clean up:
// deleting the record of a running migration cancels it.
const isRunning = (m: KObject) => !['Succeeded', 'Failed'].includes(phaseOf(m))
const started = (m: KObject) => Date.parse(m.status?.migrationState?.startTimestamp ?? m.metadata.creationTimestamp ?? '') || 0
/** One that failed before it began has no end of its own, only the moment its phase changed. */
const ended = (m: KObject) => Date.parse(m.status?.migrationState?.endTimestamp ?? m.status?.phaseTransitionTimestamps?.find((t: any) => t.phase === phaseOf(m))?.phaseTransitionTimestamp ?? '') || 0
function took(m: KObject): number | null {
  const end = isRunning(m) ? now.value : ended(m)
  return end && started(m) ? Math.max(0, end - started(m)) : null
}
const nameOf = (m: KObject) => `${m.metadata.namespace}/${m.spec?.vmiName}`
const mayDelete = (m: KObject) => can({ verb: 'delete', ...KIND, namespace: m.metadata.namespace })

const migrations = computed(() => [...watched.items.value].sort((a, b) => started(b) - started(a)))
const activeCount = computed(() => migrations.value.filter(isRunning).length)
const finished = computed(() => migrations.value.filter((m) => !isRunning(m)))

const columns: Column<KObject>[] = [
  { key: 'vm', label: 'VM', value: nameOf },
  { key: 'phase', label: 'Phase', value: phaseOf },
  { key: 'source', label: 'Source', value: (m) => m.status?.migrationState?.sourceNode ?? '' },
  { key: 'target', label: 'Target', value: (m) => m.status?.migrationState?.targetNode ?? m.spec?.addedNodeSelector?.['kubernetes.io/hostname'] ?? '' },
  { key: 'mode', label: 'Mode', value: (m) => m.status?.migrationState?.mode ?? '' },
  { key: 'started', label: 'Started', value: started },
  { key: 'duration', label: 'Duration', align: 'right', value: took },
  { key: 'progress', label: 'Progress', sortable: false, value: () => '' },
  { key: 'policy', label: 'Policy', value: (m) => m.status?.migrationState?.migrationPolicyName ?? '' },
  { key: 'actions', label: 'Actions', sortable: false, value: () => '' },
]

function phaseClass(phase: string) {
  if (phase === 'Succeeded') return 'text-ok'
  if (phase === 'Failed') return 'text-bad'
  return 'text-info'
}

async function stop(m: KObject) {
  const ok = await confirm({ title: `Stop migrating ${m.spec?.vmiName}`, message: `Stop the live migration of ${nameOf(m)}? The VM keeps running where it is now, on ${m.status?.migrationState?.sourceNode ?? 'its current node'}.`, confirmText: 'Stop migration', danger: true })
  if (ok) await run(`Stop migrating ${m.spec?.vmiName}`, () => gateway.call('vm.migrate.cancel', { namespace: m.metadata.namespace, migration: m.metadata.name }))
}

const cleaning = ref(false)
async function cleanUp() {
  const list = finished.value.filter((m) => mayDelete(m) !== false)
  const ok = await confirm({ title: 'Remove finished migrations', message: `Delete the ${plural(list.length, 'record')} of finished migrations? Only this history goes; the VMs are not affected.`, confirmText: 'Remove records', danger: true })
  if (!ok) return
  cleaning.value = true
  // One that cannot be removed does not keep the others.
  const failures: string[] = []
  for (const m of list) {
    try {
      await k8s.delete({ apiVersion: 'kubevirt.io/v1', resource: KIND.resource, namespace: m.metadata.namespace, name: m.metadata.name })
    } catch (e) {
      // Already gone is what was asked for.
      if (!isRpcError(e) || e.status !== 404) failures.push(errorMessage(e))
    }
  }
  cleaning.value = false
  if (failures.length) toast('error', `${plural(failures.length, 'record')} could not be removed`, failures[0])
  else toast('success', 'Finished migrations removed')
}

// --- policies ----------------------------------------------------------------
const policyVersion = computed(() => cluster.versionFor('migrations.kubevirt.io', 'migrationpolicies'))
const policies = useClusterWatch(() => policyVersion.value, 'migrations.kubevirt.io', 'migrationpolicies')
const mayPolicy = (verb: string) => can({ verb, group: 'migrations.kubevirt.io', resource: 'migrationpolicies' })

function selectors(p: KObject): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(p.spec?.selectors?.namespaceSelector ?? {})) parts.push(`ns ${k}=${v}`)
  for (const [k, v] of Object.entries(p.spec?.selectors?.virtualMachineInstanceSelector ?? {})) parts.push(`vm ${k}=${v}`)
  return parts.join(', ')
}

const policyColumns: Column<KObject>[] = [
  { key: 'name', label: 'Policy', value: (p) => p.metadata.name },
  { key: 'selectors', label: 'Applies to', value: selectors },
  { key: 'bandwidth', label: 'Bandwidth', value: (p) => p.spec?.bandwidthPerMigration ?? '' },
  { key: 'timeout', label: 'Timeout / GiB', align: 'right', value: (p) => p.spec?.completionTimeoutPerGiB ?? '' },
  { key: 'postcopy', label: 'Post-copy', value: (p) => (p.spec?.allowPostCopy === undefined ? '' : p.spec.allowPostCopy ? 'yes' : 'no') },
  { key: 'converge', label: 'Auto-converge', value: (p) => (p.spec?.allowAutoConverge === undefined ? '' : p.spec.allowAutoConverge ? 'yes' : 'no') },
  { key: 'actions', label: 'Actions', sortable: false, value: () => '' },
]

function createPolicy() {
  openDialog(YamlDialog, {
    title: 'Create migration policy',
    mode: 'create',
    resourceRef: { apiVersion: policyVersion.value!, resource: 'migrationpolicies' },
    object: {
      apiVersion: policyVersion.value,
      kind: 'MigrationPolicy',
      metadata: { name: 'large-memory-vms' },
      spec: {
        allowAutoConverge: true,
        allowPostCopy: false,
        bandwidthPerMigration: '1Gi',
        completionTimeoutPerGiB: 300,
        selectors: {
          namespaceSelector: { 'kubernetes.io/metadata.name': 'default' },
          virtualMachineInstanceSelector: { workload: 'database' },
        },
      },
    },
  })
}

function openPolicy(p: KObject) {
  openDialog(YamlDialog, { title: `Migration policy ${p.metadata.name}`, mode: mayPolicy('update') ? 'edit' : 'view', object: p, resourceRef: { apiVersion: policyVersion.value!, resource: 'migrationpolicies' } })
}

async function deletePolicy(p: KObject) {
  const ok = await confirm({ title: `Delete migration policy ${p.metadata.name}`, message: `Delete the migration policy ${p.metadata.name}? The next migrations of the VMs it selects use the cluster’s own settings.`, confirmText: 'Delete policy', danger: true })
  if (ok) await run(`Delete ${p.metadata.name}`, () => k8s.delete({ apiVersion: policyVersion.value!, resource: 'migrationpolicies', name: p.metadata.name }))
}
</script>

<template>
  <div class="space-y-4 p-3">
    <section>
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h2 class="panel-title flex items-center gap-2"><Fa :icon="faArrowRightArrowLeft" class="text-fg-muted" /> Migrations</h2>
        <span role="status" class="chip" :class="activeCount ? 'bg-info/15 text-info' : ''">{{ activeCount }} in progress</span>
        <button type="button" class="btn btn-sm ml-auto" :disabled="cleaning || !finished.some((m) => mayDelete(m))" @click="cleanUp"><Fa :icon="faBroom" /> {{ cleaning ? 'Removing…' : 'Remove finished' }}</button>
      </div>
      <LoadState class="mb-2" what="the migrations" :from="watched" />
      <DataTable
        v-if="!watched.missing.value"
        label="Migrations"
        :columns="columns"
        :rows="migrations"
        :row-key="(m) => m.metadata.uid"
        filterable
        filter-placeholder="Filter migrations"
        :loading="watched.loading.value"
        empty-text="No migrations. One appears here when a VM is moved to another node, for as long as its record exists."
        @activate="(m) => router.push(routeTo({ kind: 'vm', name: m.spec?.vmiName, namespace: m.metadata.namespace }))"
      >
        <template #cell-vm="{ row }"><span><span class="text-fg-muted">{{ row.metadata.namespace }}/</span>{{ row.spec?.vmiName }}</span></template>
        <template #cell-phase="{ row, value }">
          <span :class="phaseClass(value as string)">{{ value }}</span>
          <span v-if="row.status?.migrationState?.failureReason" class="block max-w-96 min-w-48 pb-1 text-xs whitespace-normal text-fg-muted">{{ row.status.migrationState.failureReason }}</span>
        </template>
        <template #cell-started="{ value }">{{ dateTime(value as number) }}</template>
        <template #cell-duration="{ value }">{{ value === null ? '—' : duration(value as number) }}</template>
        <template #cell-progress="{ row }">
          <MigrationProgress v-if="isRunning(row)" :namespace="row.metadata.namespace!" :name="row.spec?.vmiName" compact />
        </template>
        <template #cell-actions="{ row }">
          <button v-if="isRunning(row)" type="button" class="btn btn-sm btn-danger" :disabled="mayDelete(row) !== true" :title="mayDelete(row) === false ? 'You may not stop migrations here' : undefined" :aria-label="`Stop migrating ${row.spec?.vmiName}`" @click.stop="stop(row)"><Fa :icon="faBan" /> Stop</button>
        </template>
      </DataTable>
    </section>

    <section v-if="policyVersion">
      <div class="mb-2 flex items-center gap-2">
        <h2 class="panel-title flex items-center gap-2"><Fa :icon="faScaleBalanced" class="text-fg-muted" /> Migration policies</h2>
        <button type="button" class="btn btn-sm ml-auto" :disabled="mayPolicy('create') !== true" :title="mayPolicy('create') === false ? 'You may not create migration policies' : undefined" @click="createPolicy"><Fa :icon="faPlus" /> Create policy</button>
      </div>
      <p class="mb-2 text-fg-muted">Policies override the cluster's live-migration settings for the VMs and namespaces they select.</p>
      <LoadState class="mb-2" what="the migration policies" :from="policies" />
      <DataTable v-if="!policies.missing.value" label="Migration policies" :columns="policyColumns" :rows="policies.items.value" :row-key="(p) => p.metadata.uid" :loading="policies.loading.value" empty-text="No migration policies. Every VM moves with the cluster's own settings." @activate="openPolicy">
        <template #cell-selectors="{ value }"><span class="mono text-fg-muted">{{ value || 'everything' }}</span></template>
        <template #cell-actions="{ row }">
          <span class="flex justify-end gap-1">
            <button type="button" class="btn btn-sm" :aria-label="`${mayPolicy('update') ? 'Edit' : 'View'} ${row.metadata.name}`" @click.stop="openPolicy(row)"><Fa :icon="mayPolicy('update') ? faPenToSquare : faEye" /> {{ mayPolicy('update') ? 'Edit' : 'View' }}</button>
            <button type="button" class="btn btn-sm btn-danger" :disabled="mayPolicy('delete') !== true" :aria-label="`Delete ${row.metadata.name}`" @click.stop="deletePolicy(row)"><Fa :icon="faTrash" /></button>
          </span>
        </template>
      </DataTable>
    </section>
  </div>
</template>
