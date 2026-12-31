<script setup lang="ts">
import { computed, ref } from 'vue'
import { faCamera, faClockRotateLeft, faTrash, faCircleCheck, faSpinner, faCircleXmark } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s, vmApi } from '@/api/k8s'
import { useCluster } from '@/stores/cluster'
import { useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { confirm, openDialog, run } from '@/services/dialogs'
import { age, dateTime } from '@/util/format'
import { condition, vmState } from '@/util/kubevirt'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import SnapshotDialog from './SnapshotDialog.vue'
import { SNAPSHOT_GATE_OFF, useFeatureGate } from './featureGates'
import { held } from './update'

const props = defineProps<{ ctx: ObjectContext }>()
const cluster = useCluster()
const gate = useFeatureGate('Snapshot')

const snapshotVersion = computed(() => cluster.versionFor('snapshot.kubevirt.io', 'virtualmachinesnapshots'))
const restoreVersion = computed(() => cluster.versionFor('snapshot.kubevirt.io', 'virtualmachinerestores'))

const snapshots = useWatch(() => (snapshotVersion.value ? { apiVersion: snapshotVersion.value, resource: 'virtualmachinesnapshots', namespace: props.ctx.namespace } : null))
const restores = useWatch(() => (restoreVersion.value ? { apiVersion: restoreVersion.value, resource: 'virtualmachinerestores', namespace: props.ctx.namespace } : null))

const mine = computed(() => snapshots.items.value.filter((s) => s.spec?.source?.name === props.ctx.name && (s.spec?.source?.kind ?? 'VirtualMachine') === 'VirtualMachine'))
const myRestores = computed(() => restores.items.value.filter((r) => r.spec?.target?.name === props.ctx.name))
const selected = ref<string | null>(null)
const current = computed(() => mine.value.find((s) => s.metadata.uid === selected.value) ?? null)

const allowed = (verb: string, resource: string) => can({ verb, group: 'snapshot.kubevirt.io', resource, namespace: props.ctx.namespace }) === true
const mayCreate = computed(() => allowed('create', 'virtualmachinesnapshots'))
const mayRestore = computed(() => allowed('create', 'virtualmachinerestores'))
const mayDelete = computed(() => allowed('delete', 'virtualmachinesnapshots'))

function status(s: KObject): 'ready' | 'failed' | 'progress' {
  if (s.status?.readyToUse) return 'ready'
  return s.status?.phase === 'Failed' || s.status?.error ? 'failed' : 'progress'
}
const taken = (s: KObject) => s.status?.creationTime ?? s.metadata.creationTimestamp

function restoreStatus(r: KObject): 'complete' | 'failed' | 'in progress' {
  if (r.status?.complete) return 'complete'
  return condition(r, 'Failure')?.status === 'True' ? 'failed' : 'in progress'
}
const restored = (r: KObject) => r.status?.restoreTime ?? r.metadata.creationTimestamp

/** Why the chosen snapshot cannot be gone back to now. */
const blocked = computed(() => {
  if (!current.value || !mayRestore.value || gate.value === false) return null
  if (status(current.value) !== 'ready') return `${current.value.metadata.name} is not ready to go back to.`
  if (myRestores.value.some((r) => restoreStatus(r) === 'in progress')) return `${props.ctx.name} is being rolled back already.`
  return vmState(props.ctx.object, props.ctx.related.vmi) === 'stopped' ? null : `Stop ${props.ctx.name} first to roll it back.`
})
const mayRollBack = computed(() => !!current.value && mayRestore.value && gate.value !== false && !blocked.value)

const columns: Column<KObject>[] = [
  { key: 'name', label: 'Name', value: (s) => s.metadata.name },
  { key: 'created', label: 'Date', value: (s) => Date.parse(taken(s) ?? '') || 0 },
  { key: 'state', label: 'State', value: status },
  { key: 'indications', label: 'Consistency', value: (s) => (s.status?.indications ?? []).join(', ') },
  { key: 'volumes', label: 'Disks', value: (s) => (s.status?.snapshotVolumes?.includedVolumes ?? []).length },
  { key: 'description', label: 'Description', value: (s) => s.metadata.annotations?.['kubevirt-webgui/description'] ?? '' },
]

const restoreColumns: Column<KObject>[] = [
  { key: 'name', label: 'Restore', value: (r) => r.metadata.name },
  { key: 'snapshot', label: 'From snapshot', value: (r) => r.spec?.virtualMachineSnapshotName },
  { key: 'time', label: 'Restored', value: (r) => Date.parse(restored(r) ?? '') || 0 },
  { key: 'complete', label: 'Status', value: restoreStatus },
]

async function rollback() {
  if (!mayRollBack.value) return
  const { namespace, name } = props.ctx
  const snapshot = current.value!.metadata.name
  const ok = await confirm({
    title: `Rollback ${name} to ${snapshot}`,
    message: `Roll ${name} back to ${snapshot}, taken ${dateTime(taken(current.value!))}?\nIts disks and settings go back to that moment. Everything written since is lost.`,
    confirmText: 'Rollback',
    danger: true,
  })
  if (ok) await run(`Rollback ${name}`, () => vmApi.restore(namespace!, name, snapshot, restoreVersion.value ?? undefined), { openLog: true })
}

async function remove() {
  const { namespace } = props.ctx
  const { name } = current.value!.metadata
  const ok = await confirm({ title: `Remove snapshot ${name}`, message: `The snapshot of ${props.ctx.name} and the volume snapshots it holds are deleted. ${props.ctx.name} itself stays as it is, but cannot go back to that moment any more.`, confirmText: 'Remove', danger: true })
  if (ok) await run(`Remove snapshot ${name}`, () => k8s.delete({ apiVersion: snapshotVersion.value!, resource: 'virtualmachinesnapshots', namespace, name }))
}
</script>

<template>
  <div class="space-y-4 p-3">
    <Notice v-if="gate === false" kind="error" title="Snapshots are switched off">{{ SNAPSHOT_GATE_OFF }}</Notice>
    <Notice v-if="!snapshotVersion" kind="warning" title="This cluster has no VM snapshots">It does not serve snapshot.kubevirt.io, which comes with KubeVirt.</Notice>
    <Notice v-if="!cluster.has('snapshot.storage.k8s.io')" kind="warning" title="Disk snapshots are unavailable">
      The cluster does not serve the CSI snapshot API (snapshot.storage.k8s.io). Install the snapshot controller and a VolumeSnapshotClass for your storage to snapshot disks.
    </Notice>
    <LoadError v-if="snapshots.error.value" what="the snapshots" :error="snapshots.error.value" @retry="snapshots.retry" />
    <DataTable
      :label="`Snapshots of ${ctx.name}`"
      :columns="columns"
      :rows="mine"
      :row-key="(s) => s.metadata.uid"
      :selected="selected"
      :loading="!!snapshotVersion && !snapshots.synced.value"
      :default-sort="{ key: 'created', dir: 'desc' }"
      :empty-text="snapshots.error.value ? 'Not loaded' : 'No snapshots. Take one before risky changes.'"
      @select="(s) => (selected = s.metadata.uid)"
      @activate="rollback"
    >
      <template #toolbar>
        <button type="button" class="btn btn-primary" :disabled="!ctx.object || !mayCreate || gate === false" @click="openDialog(SnapshotDialog, { ctx: held(ctx) })"><Fa :icon="faCamera" /> Take snapshot</button>
        <button type="button" class="btn" :disabled="!mayRollBack" @click="rollback"><Fa :icon="faClockRotateLeft" /> Rollback</button>
        <button type="button" class="btn" :disabled="!current || !mayDelete" @click="remove"><Fa :icon="faTrash" /> Remove</button>
        <span v-if="blocked" role="status" class="text-xs text-fg-muted">{{ blocked }}</span>
      </template>
      <template #cell-created="{ row }">
        {{ dateTime(taken(row)) }}
        <span class="ml-1 text-fg-subtle">({{ age(taken(row)) }} ago)</span>
      </template>
      <template #cell-state="{ row, value }">
        <span v-if="value === 'ready'" class="text-ok"><Fa :icon="faCircleCheck" /> ready</span>
        <template v-else-if="value === 'failed'">
          <span class="text-bad"><Fa :icon="faCircleXmark" /> failed</span>
          <span v-if="row.status.error?.message" class="ml-1 whitespace-normal text-fg-muted">{{ row.status.error.message }}</span>
        </template>
        <span v-else class="text-info"><Fa :icon="faSpinner" spin /> {{ row.status?.phase ?? 'pending' }}</span>
      </template>
      <template #cell-description="{ value }"><span class="text-fg-muted">{{ value }}</span></template>
    </DataTable>
    <LoadError v-if="restores.error.value" what="the rollback history" :error="restores.error.value" @retry="restores.retry" />
    <section v-if="myRestores.length">
      <h2 class="panel-title mb-2">Rollback history</h2>
      <DataTable :label="`Rollbacks of ${ctx.name}`" :columns="restoreColumns" :rows="myRestores" :row-key="(r) => r.metadata.uid" :default-sort="{ key: 'time', dir: 'desc' }">
        <template #cell-time="{ row }">{{ dateTime(restored(row)) }}</template>
        <template #cell-complete="{ row, value }">
          <span :class="value === 'complete' ? 'text-ok' : value === 'failed' ? 'text-bad' : 'text-info'">{{ value }}</span>
          <span v-if="value === 'failed'" class="ml-1 whitespace-normal text-fg-muted">{{ condition(row, 'Failure')!.reason }}</span>
        </template>
      </DataTable>
    </section>
  </div>
</template>
