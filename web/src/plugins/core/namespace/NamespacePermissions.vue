<script setup lang="ts">
import { computed, ref } from 'vue'
import { faPlus, faTrash, faUserShield, faRotate } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { gateway, errorMessage } from '@/api/gateway'
import { useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { confirm, openDialog, run } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import RoleBindingDialog from './RoleBindingDialog.vue'

const props = defineProps<{ ctx: ObjectContext }>()
const bindings = useWatch(() => ({ apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: props.ctx.name }))

interface Subject {
  kind: string
  name: string
  namespace?: string
}
interface Row {
  key: string
  binding: KObject
  subject: Subject
}

const rows = computed<Row[]>(() =>
  bindings.items.value.flatMap((b) => ((b.subjects ?? []) as Subject[]).map((subject, i) => ({ key: `${b.metadata.uid}/${i}`, binding: b, subject }))),
)
const who = (s: Subject) => (s.kind === 'ServiceAccount' ? `${s.name}@${s.namespace ?? props.ctx.name}` : s.name)

const columns: Column<Row>[] = [
  { key: 'subject', label: 'Subject', value: (r) => who(r.subject) },
  { key: 'kind', label: 'Type', value: (r) => r.subject.kind },
  { key: 'role', label: 'Role', value: (r) => r.binding.roleRef.name },
  { key: 'roleKind', label: 'Role kind', value: (r) => r.binding.roleRef.kind },
  { key: 'binding', label: 'Binding', value: (r) => r.binding.metadata.name },
  { key: 'actions', label: 'Action', sortable: false, value: () => '' },
]

const canCreate = computed(() => can({ verb: 'create', group: 'rbac.authorization.k8s.io', resource: 'rolebindings', namespace: props.ctx.name }) === true)
const mayRemove = (verb: string) => can({ verb, group: 'rbac.authorization.k8s.io', resource: 'rolebindings', namespace: props.ctx.name }) === true

/** The subjects of a binding that keep the role when this one is removed. */
const others = ({ binding, subject }: Row) => (binding.subjects as Subject[]).filter((s) => s.kind !== subject.kind || who(s) !== who(subject))
/** The last subject takes the binding with it; one of several is patched out of it. */
const canRemove = (row: Row) => mayRemove(others(row).length ? 'patch' : 'delete')

async function remove(row: Row) {
  const b = row.binding
  const name = `${row.subject.kind} ${who(row.subject)}`
  const keep = others(row)
  const ok = await confirm({
    title: 'Remove permission',
    message: keep.length
      ? `Remove ${name} from the binding ${b.metadata.name}, which grants ${b.roleRef.name} in ${props.ctx.name}? ${keep.length === 1 ? '1 other subject keeps' : `${keep.length} other subjects keep`} the role.`
      : `Delete the binding ${b.metadata.name}, which grants ${b.roleRef.name} in ${props.ctx.name} to ${name}? The right ends at once.`,
    confirmText: 'Remove',
    danger: true,
  })
  if (!ok) return
  const ref = { apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: props.ctx.name, name: b.metadata.name }
  if (keep.length) await run('Remove permission', () => k8s.patch(ref, { metadata: { resourceVersion: b.metadata.resourceVersion }, subjects: keep }))
  else await run('Remove permission', () => k8s.delete(ref))
}

// What the signed-in user may do here.
interface Rule {
  apiGroups?: string[]
  resources?: string[]
  verbs: string[]
}
const rules = ref<Rule[] | null>(null)
const incomplete = ref(false)
const rulesError = ref<string | null>(null)
async function loadRules() {
  rulesError.value = null
  try {
    const status = await gateway.call<{ resourceRules: Rule[]; incomplete: boolean }>('access.rules', { namespace: props.ctx.name })
    rules.value = status.resourceRules.filter((r) => (r.apiGroups ?? []).some((g) => g === '*' || g === '' || g.includes('kubevirt')))
    incomplete.value = status.incomplete
  } catch (e) {
    rulesError.value = errorMessage(e)
  }
}
</script>

<template>
  <div class="space-y-4 p-3">
    <section>
      <div class="mb-2 flex items-center gap-2">
        <h2 class="panel-title">Role bindings</h2>
        <button type="button" class="btn btn-sm ml-auto" :disabled="!canCreate" @click="openDialog(RoleBindingDialog, { namespace: ctx.name })"><Fa :icon="faPlus" /> Add permission</button>
      </div>
      <LoadError v-if="bindings.error.value" what="the role bindings" :error="bindings.error.value" @retry="bindings.retry" />
      <DataTable v-else label="Role bindings" :columns="columns" :rows="rows" :row-key="(r) => r.key" filterable :loading="!bindings.synced.value" empty-text="No role bindings in this namespace">
        <template #cell-role="{ value }"><span class="mono" :class="String(value).startsWith('kubevirt.io:') ? 'text-accent' : ''">{{ value }}</span></template>
        <template #cell-actions="{ row }">
          <button type="button" class="btn btn-sm btn-ghost text-bad" :disabled="!canRemove(row)" @click="remove(row)"><Fa :icon="faTrash" /> Remove</button>
        </template>
      </DataTable>
      <p class="mt-2 text-xs text-fg-muted">Cluster-wide ClusterRoleBindings also apply here and are managed at the datacenter level.</p>
    </section>

    <section>
      <div class="mb-2 flex items-center gap-2">
        <h2 class="panel-title"><Fa :icon="faUserShield" class="mr-1 text-fg-muted" /> Your access in {{ ctx.name }}</h2>
        <button type="button" class="btn btn-sm ml-auto" @click="loadRules"><Fa :icon="faRotate" /> {{ rules ? 'Refresh' : 'Show' }}</button>
      </div>
      <LoadError v-if="rulesError" what="your access" :error="rulesError" @retry="loadRules" />
      <template v-else-if="rules">
        <Notice v-if="incomplete" kind="warning" class="mb-2">The server could not work out all of your rights, so this list may be missing some.</Notice>
        <ScrollArea label="Your access">
          <table class="table-dense">
            <thead><tr><th class="w-64">API groups</th><th>Resources</th><th class="w-72">Verbs</th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in rules" :key="i">
                <td class="mono">{{ r.apiGroups!.map((g) => g || 'core').join(', ') }}</td>
                <td class="mono min-w-48 whitespace-normal">{{ (r.resources ?? []).join(', ') }}</td>
                <td class="mono">{{ r.verbs.join(', ') }}</td>
              </tr>
              <tr v-if="!rules.length"><td colspan="3" class="h-12 text-center text-fg-subtle">No rules for core, KubeVirt or CDI resources</td></tr>
            </tbody>
          </table>
        </ScrollArea>
      </template>
    </section>
  </div>
</template>
