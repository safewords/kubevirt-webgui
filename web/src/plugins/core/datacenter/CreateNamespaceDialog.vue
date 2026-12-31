<script setup lang="ts">
/** A new namespace: its name, what it is for, and labels for policies to select it by. */
import { computed, nextTick, ref, useId } from 'vue'
import { faFolderPlus, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { toast } from '@/services/dialogs'
import { isDnsLabel } from '@/util/format'

const emit = defineEmits<{ close: [result?: string] }>()

const name = ref('')
const description = ref('')
const labels = ref<Array<{ key: string; value: string }>>([])
const error = ref<string | null>(null)
const busy = ref(false)
const form = useId()
/** Problems show once someone tried to create, then as they are fixed. */
const tried = ref(false)
const nameProblem = computed(() => (tried.value && !isDnsLabel(name.value.trim()) ? 'Use lowercase letters, digits and dashes, starting and ending with a letter or digit; up to 63 characters.' : null))
const given = computed(() => labels.value.map((l) => ({ key: l.key.trim(), value: l.value.trim() })).filter((l) => l.key || l.value))
const labelProblem = computed(() => {
  if (!tried.value) return null
  if (given.value.some((l) => !l.key)) return 'A label with a value needs a key.'
  const twice = given.value.find((l, i) => given.value.findIndex((o) => o.key === l.key) !== i)
  return twice ? `The label ${twice.key} is there twice.` : null
})

async function addLabel() {
  labels.value.push({ key: '', value: '' })
  await nextTick()
  document.getElementById(`${form}-key-${labels.value.length - 1}`)!.focus()
}

async function submit() {
  tried.value = true
  if (busy.value) return
  if (nameProblem.value) {
    await nextTick()
    return document.getElementById(form)!.querySelector<HTMLElement>('[aria-invalid]')!.focus()
  }
  if (labelProblem.value) return
  error.value = null
  busy.value = true
  const wanted = name.value.trim()
  try {
    const body = {
      apiVersion: 'v1',
      kind: 'Namespace',
      metadata: {
        name: wanted,
        labels: Object.fromEntries(given.value.map((l) => [l.key, l.value])),
        annotations: description.value.trim() ? { 'kubevirt-webgui/description': description.value.trim() } : undefined,
      },
    }
    await k8s.create({ apiVersion: 'v1', resource: 'namespaces' }, body)
    toast('success', 'Namespace created', wanted)
    emit('close', wanted)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="Create namespace" :icon="faFolderPlus" width="520px" @close="emit('close')">
    <form :id="form" class="space-y-3" novalidate @submit.prevent="submit">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <Field v-slot="field" label="Name" required :error="nameProblem">
        <input v-bind="field" v-model="name" class="input mono" placeholder="team-vms" autofocus autocomplete="off" />
      </Field>
      <Field v-slot="field" label="Description" hint="Optional. What it is for, or who looks after it.">
        <input v-bind="field" v-model="description" class="input" />
      </Field>
      <fieldset>
        <div class="mb-1 flex items-center justify-between">
          <legend class="label mb-0">Labels</legend>
          <button type="button" class="btn btn-sm btn-ghost" @click="addLabel"><Fa :icon="faPlus" /> Add label</button>
        </div>
        <div v-for="(label, i) in labels" :key="i" class="mb-1.5 flex gap-2">
          <input :id="`${form}-key-${i}`" v-model="label.key" class="input mono" placeholder="key" :aria-label="`Key of label ${i + 1}`" autocomplete="off" />
          <input v-model="label.value" class="input mono" placeholder="value" :aria-label="`Value of label ${i + 1}`" autocomplete="off" />
          <button type="button" class="btn btn-ghost" :aria-label="`Remove label ${label.key || i + 1}`" @click="labels.splice(i, 1)"><Fa :icon="faXmark" /></button>
        </div>
        <p v-if="labelProblem" role="alert" class="text-xs text-bad">{{ labelProblem }}</p>
      </fieldset>
    </form>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="submit" :form="form" class="btn btn-primary" :aria-disabled="busy"><Fa :icon="faFolderPlus" /> {{ busy ? 'Creating…' : 'Create' }}</button>
    </template>
  </Modal>
</template>
