<script setup lang="ts">
/** Grant a role in a namespace: Proxmox's "Add permission". */
import { computed, ref, useId } from 'vue'
import { faUserPlus } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { toast } from '@/services/dialogs'
import { randomSuffix, toDnsLabel } from '@/util/format'

const props = defineProps<{ namespaces: string[]; namespace: string; clusterRoles: string[]; subject?: { kind: string; name: string; namespace?: string } }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

const namespace = ref(props.namespace)
const roleKind = ref<'ClusterRole' | 'Role'>('ClusterRole')
const role = ref('kubevirt.io:edit')
const SUBJECTS: Record<string, { label: string; hint?: string; example: string }> = {
  User: { label: 'User name', hint: 'As the cluster knows it, such as the e-mail address of single sign-on.', example: 'alice@example.com' },
  Group: { label: 'Group', example: 'vm-operators' },
  ServiceAccount: { label: 'ServiceAccount name', example: 'ci-bot' },
}
const subjectKind = ref(props.subject?.kind ?? 'User')
const subjectName = ref(props.subject?.name ?? '')
const subjectNamespace = ref(props.subject?.namespace ?? props.namespace)
const name = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

const SUGGESTED = [
  { name: 'kubevirt.io:view', hint: 'See VMs and their status' },
  { name: 'kubevirt.io:edit', hint: 'Manage and operate VMs' },
  { name: 'kubevirt.io:admin', hint: 'Everything, including migrations and snapshots' },
  { name: 'view', hint: 'Read everything in the namespace' },
  { name: 'edit', hint: 'Change most objects' },
  { name: 'admin', hint: 'Full control, including RBAC' },
]
/** Only ClusterRoles are known here; a Role is one of the namespace's own. */
const known = computed(() => (roleKind.value === 'ClusterRole' ? [...SUGGESTED.map((s) => s.name), ...otherRoles.value] : []))
const roleHint = computed(() => (roleKind.value === 'Role' ? `A Role defined in ${namespace.value}.` : (SUGGESTED.find((s) => s.name === role.value.trim())?.hint ?? 'A role of your cluster')))
function changeKind() {
  role.value = roleKind.value === 'ClusterRole' ? 'kubevirt.io:edit' : ''
}
const otherRoles = computed(() => props.clusterRoles.filter((r) => !SUGGESTED.some((s) => s.name === r)).sort())

const suffix = randomSuffix(4)
const generated = computed(() => `${toDnsLabel(`${role.value.replace(/[^a-z0-9]+/gi, '-')}-${subjectName.value.split(':').pop()}`).slice(0, 52) || 'binding'}-${suffix}`)

const form = useId()
/** Problems show once someone tried to add, then go as they are fixed. */
const tried = ref(false)
const problems = computed(() =>
  tried.value
    ? {
        role: role.value.trim() ? null : 'Which role should they have?',
        subject: subjectName.value.trim() ? null : `Which ${subjectKind.value === 'ServiceAccount' ? 'ServiceAccount' : subjectKind.value.toLowerCase()} should have it?`,
        name: /^[a-z0-9.:-]*$/.test(name.value.trim()) ? null : 'Use lowercase letters, digits, dashes, dots and colons.',
      }
    : { role: null, subject: null, name: null },
)

async function submit() {
  tried.value = true
  if (busy.value) return
  const wrong = (['role', 'subject', 'name'] as const).find((key) => problems.value[key])
  if (wrong) return document.getElementById(`${form}-${wrong}`)!.querySelector('input')!.focus()
  error.value = null
  busy.value = true
  try {
    const subject: Record<string, string> = { kind: subjectKind.value, name: subjectName.value.trim() }
    if (subjectKind.value === 'ServiceAccount') subject.namespace = subjectNamespace.value
    else subject.apiGroup = 'rbac.authorization.k8s.io'
    await k8s.create(
      { apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: namespace.value },
      {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: { name: name.value.trim() || generated.value, namespace: namespace.value, labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui' } },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: roleKind.value, name: role.value.trim() },
        subjects: [subject],
      },
    )
    toast('success', 'Permission added', `${subjectName.value.trim()} has ${role.value.trim()} in ${namespace.value}.`)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="Add permission" :icon="faUserPlus" width="560px" @close="emit('close')">
    <form :id="form" class="space-y-3" novalidate @submit.prevent="submit">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field v-slot="field" label="Namespace">
          <select v-bind="field" v-model="namespace" class="input">
            <option v-for="ns in namespaces" :key="ns" :value="ns">{{ ns }}</option>
          </select>
        </Field>
        <Field v-slot="field" label="Role kind">
          <select v-bind="field" v-model="roleKind" class="input" @change="changeKind">
            <option value="ClusterRole">ClusterRole (shared definition)</option>
            <option value="Role">Role (defined in the namespace)</option>
          </select>
        </Field>
      </div>
      <Field :id="`${form}-role`" v-slot="field" label="Role" required :hint="roleHint" :error="problems.role">
        <input v-bind="field" v-model="role" class="input mono" :list="`${form}-roles`" :placeholder="roleKind === 'ClusterRole' ? 'kubevirt.io:edit' : 'vm-operator'" autocomplete="off" />
        <datalist :id="`${form}-roles`">
          <option v-for="r in known" :key="r" :value="r">{{ SUGGESTED.find((s) => s.name === r)?.hint }}</option>
        </datalist>
      </Field>
      <div class="grid gap-3 sm:grid-cols-[150px_1fr]">
        <Field v-slot="field" label="Subject kind">
          <select v-bind="field" v-model="subjectKind" class="input">
            <option>User</option>
            <option>Group</option>
            <option>ServiceAccount</option>
          </select>
        </Field>
        <Field :id="`${form}-subject`" v-slot="field" :label="SUBJECTS[subjectKind].label" required :hint="SUBJECTS[subjectKind].hint" :error="problems.subject">
          <input v-bind="field" v-model="subjectName" class="input mono" :placeholder="SUBJECTS[subjectKind].example" autocomplete="off" />
        </Field>
      </div>
      <Field v-if="subjectKind === 'ServiceAccount'" v-slot="field" label="ServiceAccount namespace">
        <select v-bind="field" v-model="subjectNamespace" class="input">
          <option v-for="ns in namespaces" :key="ns" :value="ns">{{ ns }}</option>
        </select>
      </Field>
      <Field :id="`${form}-name`" v-slot="field" label="Binding name" :hint="`Leave empty for ${generated}.`" :error="problems.name">
        <input v-bind="field" v-model="name" class="input mono" autocomplete="off" />
      </Field>
    </form>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="submit" :form="form" class="btn btn-primary" :aria-disabled="busy"><Fa :icon="faUserPlus" /> {{ busy ? 'Adding…' : 'Add permission' }}</button>
    </template>
  </Modal>
</template>
