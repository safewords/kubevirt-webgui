<script setup lang="ts">
/** Create or edit a ResourceQuota with the limits that matter for VMs. */
import { computed, reactive, ref } from 'vue'
import { faScaleBalanced } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { isDnsLabel } from '@/util/format'
import { toast } from '@/services/dialogs'

const props = defineProps<{ namespace: string; quota?: KObject | null }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

const FIELDS: Array<{ key: string; label: string; hint: string; count?: boolean }> = [
  { key: 'requests.cpu', label: 'CPU requests', hint: 'cores, e.g. 16 or 500m' },
  { key: 'limits.cpu', label: 'CPU limits', hint: 'cores' },
  { key: 'requests.memory', label: 'Memory requests', hint: 'e.g. 64Gi' },
  { key: 'limits.memory', label: 'Memory limits', hint: 'e.g. 64Gi' },
  { key: 'requests.storage', label: 'Storage requests', hint: 'total PVC size, e.g. 1Ti' },
  { key: 'persistentvolumeclaims', label: 'Disks (PVCs)', hint: 'count', count: true },
  { key: 'count/virtualmachines.kubevirt.io', label: 'Virtual machines', hint: 'count', count: true },
  { key: 'count/virtualmachineinstances.kubevirt.io', label: 'Running VM instances', hint: 'count', count: true },
  { key: 'pods', label: 'Pods', hint: 'count (each running VM uses one)', count: true },
]

const editing = computed(() => !!props.quota)
const name = ref(props.quota?.metadata.name ?? 'vm-quota')
const before = Object.fromEntries(FIELDS.map((f) => [f.key, String(props.quota?.spec?.hard?.[f.key] ?? '')]))
const hard = reactive<Record<string, string>>({ ...before })
const busy = ref(false)
const error = ref<string | null>(null)

/** A quota that exists keeps the name it has, which may be one this form would not give. */
const nameProblem = computed(() => (editing.value || isDnsLabel(name.value) ? null : 'Use lowercase letters, digits and dashes, up to 63 characters.'))
const quantityPattern = /^[0-9]+(\.[0-9]+)?(m|k|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$/
function problem(f: (typeof FIELDS)[number]) {
  const value = hard[f.key].trim()
  if (!value) return null
  if (f.count) return /^\d+k?$/.test(value) ? null : 'Not a whole number'
  return quantityPattern.test(value) ? null : 'Not a valid quantity'
}
const empty = computed(() => FIELDS.every((f) => !hard[f.key].trim()))
const ready = computed(() => !nameProblem.value && !FIELDS.some(problem) && (editing.value || !empty.value))

async function save() {
  error.value = null
  busy.value = true
  try {
    const values: Record<string, string | null> = {}
    for (const f of FIELDS) {
      const v = hard[f.key].trim()
      // What was not touched here may have been changed elsewhere in the meantime.
      if (v !== before[f.key]) values[f.key] = v || null
    }
    const ref = { apiVersion: 'v1', resource: 'resourcequotas', namespace: props.namespace }
    if (editing.value) {
      await k8s.patch({ ...ref, name: name.value }, { spec: { hard: values } })
    } else {
      await k8s.create(ref, { apiVersion: 'v1', kind: 'ResourceQuota', metadata: { name: name.value, namespace: props.namespace }, spec: { hard: values } })
    }
    toast('success', editing.value ? 'Quota updated' : 'Quota created', `${props.namespace}/${name.value}`)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="quota ? `Edit quota ${quota.metadata.name}` : `Add quota to ${namespace}`" :icon="faScaleBalanced" width="620px" @close="emit('close')">
    <div class="space-y-3">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <Field v-slot="field" label="Name" :error="nameProblem">
        <input v-bind="field" v-model="name" class="input" :disabled="editing" />
      </Field>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field v-for="f in FIELDS" :key="f.key" v-slot="field" :label="f.label" :hint="f.key" :error="problem(f)" class="min-w-0 break-words">
          <input v-bind="field" v-model="hard[f.key]" class="input mono" :placeholder="f.hint" />
        </Field>
      </div>
      <p class="text-xs text-fg-muted">Leave a field empty for no limit. A quota on CPU or memory requires every pod in the namespace to declare it, the launcher pod of each VM included. KubeVirt declares the requests from the VM's memory and CPU, but not the limits.</p>
      <p v-if="empty && !editing" class="text-xs text-fg-muted">Fill in at least one limit to create the quota.</p>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !ready" @click="save">{{ editing ? 'Save' : 'Create' }}</button>
    </template>
  </Modal>
</template>
