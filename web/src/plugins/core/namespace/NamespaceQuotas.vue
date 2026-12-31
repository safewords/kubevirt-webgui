<script setup lang="ts">
import { computed } from 'vue'
import { faPlus, faPenToSquare, faTrash } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { confirm, openDialog, run } from '@/services/dialogs'
import { quantity, bytes } from '@/util/format'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import QuotaDialog from './QuotaDialog.vue'

const props = defineProps<{ ctx: ObjectContext }>()
const quotas = useWatch(() => ({ apiVersion: 'v1', resource: 'resourcequotas', namespace: props.ctx.name }))
const limits = useWatch(() => ({ apiVersion: 'v1', resource: 'limitranges', namespace: props.ctx.name }))

const may = (verb: string) => can({ verb, resource: 'resourcequotas', namespace: props.ctx.name }) === true
const canCreate = computed(() => may('create'))
const canUpdate = computed(() => may('patch'))
const canDelete = computed(() => may('delete'))

/** Memory and storage are sizes, also per storage class; a number of claims, or of objects whose group has "storage" in it, is not. */
const isBytes = (key: string) => !key.startsWith('count/') && (/(^|[./])(memory|storage|ephemeral-storage)$/.test(key) || /^(requests\.|limits\.)?hugepages-/.test(key))
const show = (key: string, value: string) => (isBytes(key) ? bytes(quantity(value)) : value)

function rows(quota: KObject) {
  const hard: Record<string, string> = quota.status?.hard ?? quota.spec?.hard ?? {}
  const used: Record<string, string> = quota.status?.used ?? {}
  return Object.keys(hard)
    .sort()
    .map((key) => {
      const limit = quantity(hard[key])
      const use = used[key] ?? '0'
      return { key, hard: hard[key], used: use, ratio: limit > 0 ? quantity(use) / limit : null }
    })
}

function add() {
  openDialog(QuotaDialog, { namespace: props.ctx.name })
}
function edit(quota: KObject) {
  openDialog(QuotaDialog, { namespace: props.ctx.name, quota })
}
async function remove(quota: KObject) {
  const ok = await confirm({ title: 'Remove quota', message: `Remove the quota ${quota.metadata.name} from ${props.ctx.name}? Nothing in the namespace will be limited by it any more.`, confirmText: 'Remove', danger: true })
  if (ok) await run('Remove quota', () => k8s.delete({ apiVersion: 'v1', resource: 'resourcequotas', namespace: props.ctx.name, name: quota.metadata.name }))
}

const BOUNDS = ['min', 'max', 'defaultRequest', 'default', 'maxLimitRequestRatio']
/** One row for each resource a limit range has something to say about. */
function limitRows(range: KObject) {
  return ((range.spec?.limits ?? []) as Array<Record<string, any>>).flatMap((limit, i) =>
    [...new Set(BOUNDS.flatMap((bound) => Object.keys(limit[bound] ?? {})))].map((resource) => ({ key: `${i}-${resource}`, type: limit.type, resource, bounds: BOUNDS.map((bound) => limit[bound]?.[resource] ?? '—') })),
  )
}
</script>

<template>
  <div class="space-y-4 p-3">
    <section>
      <div class="mb-2 flex items-center gap-2">
        <h2 class="panel-title">Resource quotas</h2>
        <button type="button" class="btn btn-sm ml-auto" :disabled="!canCreate" @click="add"><Fa :icon="faPlus" /> Add quota</button>
      </div>
      <LoadError v-if="quotas.error.value" what="the quotas" :error="quotas.error.value" @retry="quotas.retry" />
      <Notice v-else-if="!quotas.synced.value" kind="loading">Loading the quotas…</Notice>
      <Notice v-else-if="!quotas.items.value.length" kind="empty">No quotas: this namespace may use as much of the cluster as it can schedule.</Notice>
      <div v-for="quota in quotas.items.value" :key="quota.metadata.uid" class="card mb-3">
        <div class="card-header h-auto min-h-9 flex-wrap py-1.5">
          <span class="min-w-0 break-words">{{ quota.metadata.name }}</span>
          <span v-if="quota.spec?.scopes?.length" class="chip">scopes: {{ quota.spec.scopes.join(', ') }}</span>
          <span class="ml-auto flex gap-1.5">
            <button type="button" class="btn btn-sm" :aria-label="`Edit ${quota.metadata.name}`" :disabled="!canUpdate" @click="edit(quota)"><Fa :icon="faPenToSquare" /> Edit</button>
            <button type="button" class="btn btn-sm btn-danger" :aria-label="`Remove ${quota.metadata.name}`" title="Remove" :disabled="!canDelete" @click="remove(quota)"><Fa :icon="faTrash" /></button>
          </span>
        </div>
        <ScrollArea :label="`Usage of ${quota.metadata.name}`" class="border-0">
          <table class="table-dense">
            <thead>
              <tr><th class="w-80">Resource</th><th class="w-32 text-right">Used</th><th class="w-32 text-right">Limit</th><th class="min-w-40">Usage</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in rows(quota)" :key="row.key">
                <td class="mono">{{ row.key }}</td>
                <td class="text-right tabular-nums">{{ show(row.key, row.used) }}</td>
                <td class="text-right tabular-nums">{{ show(row.key, row.hard) }}</td>
                <td>
                  <div v-if="row.ratio !== null" class="flex items-center gap-2">
                    <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                      <div class="h-full rounded-full" :class="row.ratio > 0.9 ? 'bg-bad' : row.ratio > 0.75 ? 'bg-warn' : 'bg-accent'" :style="{ width: `${Math.min(1, row.ratio) * 100}%` }" />
                    </div>
                    <span class="w-14 text-right tabular-nums text-fg-muted">{{ (row.ratio * 100).toFixed(0) }}%</span>
                  </div>
                  <span v-else class="text-fg-muted">none allowed</span>
                </td>
              </tr>
            </tbody>
          </table>
        </ScrollArea>
      </div>
    </section>

    <section>
      <h2 class="panel-title mb-2">Limit ranges</h2>
      <LoadError v-if="limits.error.value" what="the limit ranges" :error="limits.error.value" @retry="limits.retry" />
      <Notice v-else-if="!limits.synced.value" kind="loading">Loading the limit ranges…</Notice>
      <Notice v-else-if="!limits.items.value.length" kind="empty">No limit ranges: pods and claims get no defaults or bounds from the namespace.</Notice>
      <div v-for="range in limits.items.value" :key="range.metadata.uid" class="card mb-3">
        <div class="card-header">{{ range.metadata.name }}</div>
        <ScrollArea :label="`Limits of ${range.metadata.name}`" class="border-0">
          <table class="table-dense">
            <thead>
              <tr><th class="w-40">Type</th><th>Resource</th><th>Min</th><th>Max</th><th>Default request</th><th>Default limit</th><th>Max limit/request ratio</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in limitRows(range)" :key="row.key">
                <td>{{ row.type }}</td>
                <td class="mono">{{ row.resource }}</td>
                <td v-for="(bound, i) in row.bounds" :key="i">{{ bound }}</td>
              </tr>
            </tbody>
          </table>
        </ScrollArea>
      </div>
    </section>
  </div>
</template>
