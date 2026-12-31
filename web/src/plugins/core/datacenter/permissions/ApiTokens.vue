<script setup lang="ts">
/** API tokens: ServiceAccounts, their permissions, and minting tokens. */
import { computed, ref, watch } from 'vue'
import { faKey, faPlus, faTrash, faUserShield, faRobot } from '@fortawesome/free-solid-svg-icons'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { useSession } from '@/stores/session'
import { useWatch } from '@/stores/watch'
import { confirm, openDialog, run, toast } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import Field from '@/components/ui/Field.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import { age, isDnsLabel } from '@/util/format'
import { isMe, useClusterWatch, useScopedWatch, type Subject } from '../helpers'
import TokenDialog from './TokenDialog.vue'
import RoleBindingDialog from './RoleBindingDialog.vue'

const props = defineProps<{ namespaces: string[]; initial: string }>()
const cluster = useCluster()
const session = useSession()
const RBAC = 'rbac.authorization.k8s.io'

const namespace = ref(props.initial)
const accounts = useWatch(() => ({ apiVersion: 'v1', resource: 'serviceaccounts', namespace: namespace.value }))
const bindings = useScopedWatch(() => (cluster.has(`${RBAC}/v1/rolebindings`) ? `${RBAC}/v1` : null), RBAC, 'rolebindings')
const clusterBindings = useClusterWatch(() => (cluster.has(`${RBAC}/v1/clusterrolebindings`) ? `${RBAC}/v1` : null), RBAC, 'clusterrolebindings')
const clusterRoles = useClusterWatch(() => (cluster.has(`${RBAC}/v1/clusterroles`) ? `${RBAC}/v1` : null), RBAC, 'clusterroles')

function rolesOf(sa: KObject): string[] {
  const matches = (b: KObject) => (b.subjects ?? []).some((s: Subject) => s.kind === 'ServiceAccount' && s.name === sa.metadata.name && s.namespace === sa.metadata.namespace)
  return [
    ...bindings.items.value.filter(matches).map((b) => `${b.roleRef?.name} (${b.metadata.namespace})`),
    ...clusterBindings.items.value.filter(matches).map((b) => `${b.roleRef?.name} (cluster)`),
  ]
}

const columns: Column<KObject>[] = [
  { key: 'name', label: 'ServiceAccount', value: (s) => s.metadata.name },
  { key: 'roles', label: 'Roles', value: (s) => rolesOf(s).join(', ') },
  { key: 'description', label: 'Description', value: (s) => s.metadata.annotations?.['kubevirt-webgui/description'] ?? '' },
  { key: 'age', label: 'Age', value: (s) => Date.parse(s.metadata.creationTimestamp ?? '') || 0 },
  { key: 'actions', label: 'Actions', sortable: false, value: () => '' },
]

const may = (verb: string) => can({ verb, group: '', resource: 'serviceaccounts', namespace: namespace.value })
const canGrant = computed(() => can({ verb: 'create', group: RBAC, resource: 'rolebindings', namespace: namespace.value }))
const canToken = computed(() => can({ verb: 'create', group: '', resource: 'serviceaccounts', subresource: 'token', namespace: namespace.value }))

const newName = ref('')
const newDescription = ref('')
const creating = ref(false)
const nameProblem = ref<string | null>(null)
const createError = ref<string | null>(null)
watch(newName, () => (nameProblem.value = null))
// An error about another namespace says nothing about this one.
watch(namespace, () => (createError.value = null))

async function createAccount() {
  const name = newName.value.trim()
  nameProblem.value = isDnsLabel(name) ? null : 'Use lowercase letters, digits and dashes; up to 63 characters.'
  // Enter twice is still one account, where it was asked for.
  if (nameProblem.value || creating.value) return
  const where = namespace.value
  const description = newDescription.value.trim()
  creating.value = true
  createError.value = null
  try {
    await k8s.create(
      { apiVersion: 'v1', resource: 'serviceaccounts', namespace: where },
      {
        apiVersion: 'v1',
        kind: 'ServiceAccount',
        metadata: {
          name,
          namespace: where,
          labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui' },
          annotations: description ? { 'kubevirt-webgui/description': description } : undefined,
        },
      },
    )
    toast('success', 'ServiceAccount created', `${where}/${name} is there. Grant it a role, then create a token.`)
    newName.value = ''
    newDescription.value = ''
  } catch (e) {
    createError.value = errorMessage(e)
  } finally {
    creating.value = false
  }
}

function token(sa: KObject) {
  openDialog(TokenDialog, { namespace: sa.metadata.namespace, name: sa.metadata.name })
}

function grant(sa: KObject) {
  openDialog(RoleBindingDialog, {
    namespaces: props.namespaces,
    namespace: sa.metadata.namespace,
    clusterRoles: clusterRoles.items.value.map((r) => r.metadata.name),
    subject: { kind: 'ServiceAccount', name: sa.metadata.name, namespace: sa.metadata.namespace },
  })
}

async function remove(sa: KObject) {
  const ok = await confirm({
    title: `Delete ServiceAccount ${sa.metadata.name}`,
    message: `Every token of ${sa.metadata.namespace}/${sa.metadata.name} stops working at once, for everything and everyone that uses one. This cannot be undone.${isMe(session.user, { kind: 'ServiceAccount', ...sa.metadata }) ? '\n\nYou are signed in with this account. Deleting it signs you out for good.' : ''}`,
    confirmText: 'Delete account',
    danger: true,
    typeToConfirm: sa.metadata.name,
  })
  if (ok) await run(`Delete ${sa.metadata.name}`, () => k8s.delete({ apiVersion: 'v1', resource: 'serviceaccounts', namespace: sa.metadata.namespace, name: sa.metadata.name }))
}
</script>

<template>
  <div class="space-y-3">
    <p class="text-fg-muted">
      Automation and people without single sign-on authenticate with ServiceAccount tokens. Create an account, grant it a role, then issue a token with an expiry. It works with <code class="mono">kubectl</code>, the API, and this GUI.
    </p>
    <div class="flex flex-wrap items-start gap-2">
      <Field v-slot="field" label="Namespace">
        <select v-bind="field" v-model="namespace" class="input w-56 max-w-full">
          <option v-for="ns in namespaces" :key="ns" :value="ns">{{ ns }}</option>
        </select>
      </Field>
      <form class="flex flex-wrap items-start gap-2 sm:ml-auto" novalidate @submit.prevent="createAccount">
        <Field v-slot="field" label="New ServiceAccount" :error="nameProblem" class="w-48">
          <input v-bind="field" v-model="newName" class="input mono" placeholder="ci-deployer" autocomplete="off" />
        </Field>
        <Field v-slot="field" label="Description (optional)" class="w-56 max-w-full">
          <input v-bind="field" v-model="newDescription" class="input" />
        </Field>
        <button type="submit" class="btn btn-primary mt-5" :disabled="may('create') !== true" :title="may('create') === false ? 'You may not create ServiceAccounts here' : undefined"><Fa :icon="faPlus" /> Create</button>
      </form>
    </div>
    <Notice v-if="createError" kind="error" title="Could not create the ServiceAccount">{{ createError }}</Notice>
    <LoadError v-if="accounts.error.value" what="the ServiceAccounts" :error="accounts.error.value" @retry="accounts.retry()" />
    <DataTable v-else label="ServiceAccounts" :columns="columns" :rows="accounts.items.value" :row-key="(s) => s.metadata.uid" filterable filter-placeholder="Filter ServiceAccounts" :default-sort="{ key: 'name', dir: 'asc' }" :loading="!accounts.synced.value" empty-text="No ServiceAccounts in this namespace">
      <template #cell-name="{ row }">
        <span class="flex items-center gap-2"><Fa :icon="faRobot" class="text-fg-muted" /><span class="mono font-medium">{{ row.metadata.name }}</span></span>
      </template>
      <template #cell-roles="{ row }">
        <span class="flex flex-wrap gap-1 whitespace-normal">
          <span v-for="role in rolesOf(row)" :key="role" class="chip mono">{{ role }}</span>
          <span v-if="!rolesOf(row).length" class="text-fg-subtle">no roles you can see</span>
        </span>
      </template>
      <template #cell-description="{ value }"><span class="text-fg-muted">{{ value }}</span></template>
      <template #cell-age="{ value }">{{ age(value as number) }}</template>
      <template #cell-actions="{ row }">
        <span class="flex justify-end gap-1">
          <button type="button" class="btn btn-sm" :aria-label="`Grant role to ${row.metadata.name}`" :disabled="canGrant !== true" @click="grant(row)"><Fa :icon="faUserShield" /> Grant role</button>
          <button type="button" class="btn btn-sm" :aria-label="`Create token for ${row.metadata.name}`" :disabled="canToken !== true" @click="token(row)"><Fa :icon="faKey" /> Create token</button>
          <button type="button" class="btn btn-sm btn-danger" :aria-label="`Delete ${row.metadata.name}`" :title="row.metadata.name === 'default' ? 'Every namespace has this account' : undefined" :disabled="row.metadata.name === 'default' || may('delete') !== true" @click="remove(row)"><Fa :icon="faTrash" /></button>
        </span>
      </template>
    </DataTable>
  </div>
</template>
