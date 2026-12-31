<script setup lang="ts">
/** Namespaces — Proxmox's resource pools. */
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { faFolderPlus, faTrash, faRotate } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject, NamespaceSummary } from '@/api/types'
import { errorMessage } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { useInventory } from '@/plugins/core/inventory'
import { confirm, openDialog, run } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import { age, bytes, quantity } from '@/util/format'
import { vmState } from '@/util/kubevirt'
import { routeTo } from '@/util/nav'
import CreateNamespaceDialog from './CreateNamespaceDialog.vue'
import { plural, useClusterWatch } from './helpers'

defineProps<{ ctx: ObjectContext }>()
const cluster = useCluster()
const inv = useInventory()
const router = useRouter()

const canCreate = computed(() => can({ verb: 'create', group: '', resource: 'namespaces' }))

interface Row {
  name: string
  phase: string
  created?: string
  description: string
  vms: number
  running: number
  disks: number
  storage: number
  system: boolean
}

const SYSTEM = /^(kube-|kubevirt$|cdi$|default$|cattle-|calico-|cilium|metallb|traefik$|longhorn|rook-)/

const rows = computed<Row[]>(() =>
  cluster.namespaces.map((ns: NamespaceSummary) => {
    const vms = inv.vms.filter((v) => v.metadata.namespace === ns.name)
    const disks = inv.pvcs.filter((p) => p.metadata.namespace === ns.name)
    return {
      name: ns.name,
      phase: ns.phase ?? 'Active',
      created: ns.created,
      description: ns.annotations?.['kubevirt-webgui/description'] ?? ns.annotations?.['openshift.io/description'] ?? '',
      vms: vms.length,
      running: vms.filter((v: KObject) => ['running', 'paused', 'migrating'].includes(vmState(v, inv.vmiFor(v)))).length,
      disks: disks.length,
      storage: disks.reduce((sum, p) => sum + quantity(p.status?.capacity?.storage ?? p.spec?.resources?.requests?.storage), 0),
      system: SYSTEM.test(ns.name),
    }
  }),
)

const columns: Column<Row>[] = [
  { key: 'name', label: 'Namespace' },
  { key: 'phase', label: 'Status' },
  { key: 'vms', label: 'VMs', align: 'right' },
  { key: 'running', label: 'Running', align: 'right' },
  { key: 'disks', label: 'Claims', align: 'right' },
  { key: 'storage', label: 'Storage', align: 'right' },
  { key: 'description', label: 'Description' },
  { key: 'created', label: 'Age', value: (r) => (r.created ? Date.parse(r.created) : 0) },
  { key: 'actions', label: 'Actions', sortable: false, value: () => '' },
]

const loading = ref(false)
const loadError = ref<string | null>(null)
async function reload() {
  loading.value = true
  loadError.value = null
  try {
    await cluster.reloadNamespaces()
  } catch (e) {
    loadError.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
// The list is read once a minute. A namespace takes a while to go: follow it.
const live = useClusterWatch(() => 'v1', '', 'namespaces')
watch(
  () => live.items.value.map((n) => `${n.metadata.name}:${n.status?.phase}`).sort().join(),
  (_now, before) => {
    if (before) void reload()
  },
)

async function create() {
  const name = await openDialog<string>(CreateNamespaceDialog)
  if (!name) return
  await reload()
  router.push(routeTo({ kind: 'namespace', name }))
}

async function remove(row: Row) {
  const inside = [row.vms && plural(row.vms, 'virtual machine'), row.disks && plural(row.disks, 'disk')].filter(Boolean).join(' and ')
  const result = await confirm({
    title: `Delete namespace ${row.name}`,
    message: `Deleting ${row.name} destroys everything in it${inside ? `, including ${inside}` : ''}. This cannot be undone.${row.system ? `\n\n${row.name} is a system namespace. The cluster or its virtualization may stop working without it.` : ''}`,
    confirmText: 'Delete namespace',
    danger: true,
    typeToConfirm: row.name,
  })
  if (!result) return
  await run(`Delete namespace ${row.name}`, () => k8s.delete({ apiVersion: 'v1', resource: 'namespaces', name: row.name }))
  await reload()
}
</script>

<template>
  <div class="space-y-3 p-3">
    <Notice v-if="!cluster.canListNamespaces" kind="info" title="Limited view">
      You cannot list namespaces, so only the ones known to this browser are shown. Add more under <RouterLink class="text-fg underline" :to="{ name: 'datacenter', params: { panel: 'my-settings' } }">My settings</RouterLink>.
    </Notice>
    <LoadError v-if="loadError" what="the namespaces" :error="loadError" @retry="reload" />
    <DataTable
      label="Namespaces"
      :columns="columns"
      :rows="rows"
      :row-key="(r) => r.name"
      filterable
      filter-placeholder="Filter namespaces"
      :default-sort="{ key: 'name', dir: 'asc' }"
      :loading="cluster.loading"
      empty-text="No namespaces"
      @activate="(r) => router.push(routeTo({ kind: 'namespace', name: r.name }))"
    >
      <template #toolbar>
        <button type="button" class="btn btn-primary" :disabled="canCreate !== true" :title="canCreate === false ? 'You may not create namespaces' : undefined" @click="create"><Fa :icon="faFolderPlus" /> Create</button>
        <button type="button" class="btn" :aria-busy="loading" @click="reload"><Fa :icon="faRotate" :spin="loading" /> Refresh</button>
      </template>
      <template #cell-name="{ row }">
        {{ row.name }}
        <span v-if="row.system" class="chip">system</span>
      </template>
      <template #cell-phase="{ value }"><span :class="value === 'Active' ? 'text-ok' : 'text-warn'">{{ value }}</span></template>
      <template #cell-running="{ value }"><span :class="(value as number) ? 'text-ok' : 'text-fg-subtle'">{{ value }}</span></template>
      <template #cell-storage="{ value }">{{ (value as number) ? bytes(value as number) : '—' }}</template>
      <template #cell-description="{ value }"><span class="text-fg-muted">{{ value }}</span></template>
      <template #cell-created="{ value }">{{ age(value as number) }}</template>
      <template #cell-actions="{ row }">
        <button
          type="button"
          class="btn btn-sm btn-danger"
          :aria-label="`Delete ${row.name}`"
          :disabled="row.phase === 'Terminating' || can({ verb: 'delete', group: '', resource: 'namespaces', name: row.name }) !== true"
          @click.stop="remove(row)"
        >
          <Fa :icon="faTrash" />
        </button>
      </template>
    </DataTable>
  </div>
</template>
