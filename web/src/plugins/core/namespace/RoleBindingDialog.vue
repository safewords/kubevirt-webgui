<script setup lang="ts">
/** Grant a role in a namespace — Proxmox's "Add permission" on a pool. */
import { computed, ref } from 'vue'
import { faUserShield } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { toDnsLabel } from '@/util/format'
import { toast } from '@/services/dialogs'

const props = defineProps<{ namespace: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

const ROLES = [
  { name: 'kubevirt.io:admin', hint: 'Full control of VMs, including consoles, migration and snapshots' },
  { name: 'kubevirt.io:edit', hint: 'Create, change and operate VMs' },
  { name: 'kubevirt.io:view', hint: 'See VMs; no changes, no consoles' },
  { name: 'admin', hint: 'Kubernetes namespace admin (includes RBAC in the namespace)' },
  { name: 'edit', hint: 'Kubernetes: change most objects' },
  { name: 'view', hint: 'Kubernetes: read most objects' },
]
const SUBJECTS = {
  User: { label: 'User name', hint: 'As the API server sees it, e.g. an OIDC email.' },
  Group: { label: 'Group name', hint: null },
  ServiceAccount: { label: 'ServiceAccount name', hint: null },
}

const role = ref(ROLES[0].name)
const customRole = ref('')
const subjectKind = ref<keyof typeof SUBJECTS>('User')
const subjectName = ref('')
const saNamespace = ref(props.namespace)
const busy = ref(false)
const error = ref<string | null>(null)

const roleName = computed(() => (role.value === '__custom' ? customRole.value.trim() : role.value))
const subject = computed(() =>
  subjectKind.value === 'ServiceAccount'
    ? { kind: 'ServiceAccount', name: subjectName.value.trim(), namespace: saNamespace.value.trim() }
    : { kind: subjectKind.value, name: subjectName.value.trim(), apiGroup: 'rbac.authorization.k8s.io' },
)
/**
 * What it grants, legibly, and a mark of exactly what: a user and a group may
 * share a name, and names differ in what a label cannot hold.
 */
const bindingName = computed(() => {
  const s = subject.value
  let mark = 0x811c9dc5
  for (const c of JSON.stringify([roleName.value, s])) mark = Math.imul(mark ^ c.codePointAt(0)!, 0x01000193) >>> 0
  const words = toDnsLabel(['kve', roleName.value, s.namespace, s.name].filter(Boolean).join('-')).slice(0, 55)
  return `${words.replace(/-+$/, '')}-${mark.toString(36)}`
})
const ready = computed(() => !!roleName.value && !!subject.value.name && (subjectKind.value !== 'ServiceAccount' || !!subject.value.namespace))

async function save() {
  error.value = null
  busy.value = true
  try {
    await k8s.create(
      { apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: props.namespace },
      {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: { name: bindingName.value, namespace: props.namespace, labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui' } },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: roleName.value },
        subjects: [subject.value],
      },
    )
    toast('success', 'Permission added', `${subject.value.kind} ${subject.value.name} → ${roleName.value}`)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="`Add permission in ${namespace}`" :icon="faUserShield" width="560px" @close="emit('close')">
    <div class="space-y-3">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <Field v-slot="field" label="Role (ClusterRole)" :hint="ROLES.find((r) => r.name === role)?.hint">
        <select v-bind="field" v-model="role" class="input">
          <option v-for="r in ROLES" :key="r.name" :value="r.name">{{ r.name }}</option>
          <option value="__custom">Other ClusterRole…</option>
        </select>
      </Field>
      <Field v-if="role === '__custom'" v-slot="field" label="ClusterRole name">
        <input v-bind="field" v-model="customRole" class="input mono" />
      </Field>
      <div class="grid gap-3 sm:grid-cols-[160px_1fr]">
        <Field v-slot="field" label="Subject">
          <select v-bind="field" v-model="subjectKind" class="input">
            <option v-for="(_, kind) in SUBJECTS" :key="kind" :value="kind">{{ kind }}</option>
          </select>
        </Field>
        <Field v-slot="field" :label="SUBJECTS[subjectKind].label" :hint="SUBJECTS[subjectKind].hint">
          <input v-bind="field" v-model="subjectName" class="input mono" />
        </Field>
      </div>
      <Field v-if="subjectKind === 'ServiceAccount'" v-slot="field" label="ServiceAccount namespace">
        <input v-bind="field" v-model="saNamespace" class="input mono" />
      </Field>
      <p class="text-xs break-words text-fg-muted">Creates the RoleBinding <span class="mono">{{ ready ? bindingName : '…' }}</span>. You can only grant permissions you hold yourself.</p>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !ready" @click="save">Add</button>
    </template>
  </Modal>
</template>
