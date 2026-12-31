<script setup lang="ts">
import { computed } from 'vue'
import { faPlus, faTrash, faCopy } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { useWatch } from '@/stores/watch'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'
import { confirm, openDialog, run, toast } from '@/services/dialogs'
import { copyText } from '@/util/clipboard'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { age } from '@/util/format'
import ExposeDialog from './ExposeDialog.vue'
import { endpoints, exposedVm, externalAddresses, nodeAddress, servicePorts } from './services'

const props = defineProps<{ ctx: ObjectContext }>()
const inv = useInventory()
const services = useWatch(() => ({ apiVersion: 'v1', resource: 'services', namespace: props.ctx.namespace }))
const mine = computed(() => services.items.value.filter((s) => exposedVm(s) === props.ctx.name))
const addresses = computed(() => mine.value.flatMap((s) => endpoints(s, nodeAddress(inv.nodes)).map((address) => ({ key: `${s.metadata.uid}/${address}`, address }))))

const columns: Column<KObject>[] = [
  { key: 'name', label: 'Service', value: (s) => s.metadata.name },
  { key: 'type', label: 'Type', value: (s) => s.spec?.type },
  { key: 'clusterIP', label: 'Cluster IP', value: (s) => s.spec?.clusterIP },
  { key: 'ports', label: 'Ports', value: servicePorts },
  { key: 'external', label: 'External address', value: (s) => externalAddresses(s).join(', ') },
  { key: 'age', label: 'Age', value: (s) => Date.now() - Date.parse(s.metadata.creationTimestamp!) },
  { key: 'actions', label: 'Action', sortable: false, value: () => '' },
]

const canCreate = computed(() => can({ verb: 'create', resource: 'services', namespace: props.ctx.namespace }) === true)
const canDelete = computed(() => can({ verb: 'delete', resource: 'services', namespace: props.ctx.namespace }) === true)

async function copy(text: string) {
  if (await copyText(text)) toast('success', 'Copied', text)
  else toast('error', 'Could not copy', 'The browser blocked clipboard access')
}

async function remove(s: KObject) {
  const ok = await confirm({ title: 'Delete service', message: `Delete the service ${s.metadata.name}? The VM ${props.ctx.name} stops being reachable through it, and open connections are cut.`, confirmText: 'Delete service', danger: true })
  if (ok) await run('Delete service', () => k8s.delete({ apiVersion: 'v1', resource: 'services', namespace: props.ctx.namespace, name: s.metadata.name }))
}
</script>

<template>
  <div class="space-y-3 p-3">
    <div class="flex items-center gap-2">
      <h2 class="panel-title min-w-0 break-words">Services exposing {{ ctx.name }}</h2>
      <button type="button" class="btn btn-sm btn-primary ml-auto" :disabled="!canCreate" @click="openDialog(ExposeDialog, { namespace: ctx.namespace, vm: ctx.name })"><Fa :icon="faPlus" /> Expose</button>
    </div>
    <LoadError v-if="services.error.value" what="the services" :error="services.error.value" @retry="services.retry" />
    <DataTable v-else label="Services" :columns="columns" :rows="mine" :row-key="(s) => s.metadata.uid" :loading="!services.synced.value" empty-text="Not exposed: reachable only from inside the cluster through its pod address">
      <template #cell-type="{ value }"><span class="chip">{{ value }}</span></template>
      <template #cell-external="{ row, value }"><span class="mono">{{ value || (row.spec?.type === 'LoadBalancer' ? 'pending…' : '—') }}</span></template>
      <template #cell-age="{ row }">{{ age(row.metadata.creationTimestamp) }}</template>
      <template #cell-actions="{ row }">
        <button type="button" class="btn btn-sm btn-ghost text-bad" :disabled="!canDelete" :aria-label="`Delete ${row.metadata.name}`" @click="remove(row)"><Fa :icon="faTrash" /> Delete</button>
      </template>
    </DataTable>
    <div v-if="addresses.length" class="card">
      <h2 class="card-header">Connect</h2>
      <div class="space-y-1 p-3">
        <div v-for="{ key, address } in addresses" :key="key" class="flex items-center gap-2">
          <span class="mono min-w-0 break-all">{{ address }}</span>
          <button type="button" class="btn btn-sm btn-ghost" title="Copy" :aria-label="`Copy ${address}`" @click="copy(address)"><Fa :icon="faCopy" /></button>
        </div>
      </div>
    </div>
  </div>
</template>
