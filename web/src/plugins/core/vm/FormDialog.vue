<script setup lang="ts">
/**
 * A small form in a dialog — most VM settings are a handful of fields, and a
 * dialog per setting would repeat this frame dozens of times.
 *
 * `submit` runs inside the dialog, so a refusal from the API server is shown
 * next to the fields that caused it rather than in a toast.
 *
 * `current` reads the settings as they are now. What is saved is the fields
 * the person changed, over what the others have become since the dialog opened;
 * a field somebody else changed too is asked about first.
 */
import { computed, nextTick, reactive, ref, useId, watch } from 'vue'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { errorMessage } from '@/api/gateway'

type Values = Record<string, any>

interface Option {
  value: string
  label: string
  disabled?: boolean
}

export interface FormField {
  key: string
  label: string
  type: 'text' | 'number' | 'select' | 'checkbox' | 'textarea'
  /** Given as a function, what is chosen moves to the first that is possible when it no longer is. */
  options?: Option[] | ((values: Values) => Option[])
  placeholder?: string
  hint?: string
  min?: number
  max?: number
  /** A datalist of suggestions for a text field. */
  suggestions?: string[]
  validate?: (value: any, values: Values) => string | null
  visible?: (values: Values) => boolean
}

const props = withDefaults(
  defineProps<{
    title: string
    icon?: IconDefinition
    fields: FormField[]
    current: () => Values
    description?: string
    warning?: string
    submitText?: string
    width?: string
    submit: (values: Values) => Promise<unknown>
  }>(),
  { submitText: 'Save', width: '520px' },
)
const emit = defineEmits<{ close: [values?: Values] }>()

const id = useId()
const form = ref<HTMLFormElement | null>(null)
let opened = props.current()
const values = reactive<Values>({ ...opened })
const busy = ref(false)
const error = ref<string | null>(null)
const moved = ref<string[]>([])
const touched = ref(false)

const shown = computed(() => props.fields.filter((f) => !f.visible || f.visible(values)))
const problems = computed(() => Object.fromEntries(shown.value.map((field) => [field.key, field.validate?.(values[field.key], values) ?? null])))

const optionsOf = ({ options = [] }: FormField): Option[] => (typeof options === 'function' ? options(values) : options)
watch(values, () => {
  for (const field of props.fields) {
    if (typeof field.options !== 'function') continue
    const possible = optionsOf(field).filter((o) => !o.disabled)
    if (possible.length && !possible.some((o) => o.value === values[field.key])) values[field.key] = possible[0].value
  }
})

/** Take over what changed on the server. Names what this form changes as well. */
function catchUp(): string[] {
  const now = props.current()
  const both: string[] = []
  for (const field of props.fields) {
    const { key } = field
    if (now[key] === opened[key]) continue
    if (values[key] === opened[key]) values[key] = now[key]
    else if (values[key] !== now[key]) both.push(`${field.label} is now ${worded(field, now[key])}.`)
  }
  opened = now
  return both
}

function worded(field: FormField, value: unknown): string {
  return optionsOf(field).find((o) => o.value === value)?.label ?? (value === '' ? 'empty' : `“${value}”`)
}

async function ok() {
  if (busy.value) return
  error.value = null
  moved.value = catchUp()
  if (moved.value.length) return
  touched.value = true
  if (Object.values(problems.value).some(Boolean)) {
    await nextTick()
    form.value!.querySelector<HTMLElement>('[aria-invalid=true]')!.focus()
    return
  }
  busy.value = true
  try {
    await props.submit({ ...values })
    emit('close', { ...values })
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="title" :icon="icon" :width="width" :closable="!busy" @close="emit('close')">
    <form :id="id" ref="form" class="space-y-3" novalidate @submit.prevent="ok">
      <p v-if="description" class="break-words whitespace-pre-line text-fg-muted">{{ description }}</p>
      <Notice v-if="warning" kind="warning">{{ warning }}</Notice>
      <template v-for="field in shown" :key="field.key">
        <label v-if="field.type === 'checkbox'" class="flex items-start gap-2">
          <input v-model="values[field.key]" type="checkbox" class="mt-0.5 accent-[var(--accent)]" />
          <span>
            <span class="block">{{ field.label }}</span>
            <span v-if="field.hint" class="block text-xs text-fg-muted">{{ field.hint }}</span>
          </span>
        </label>
        <Field v-else v-slot="bind" :label="field.label" :hint="field.hint" :error="touched ? problems[field.key] : null">
          <select v-if="field.type === 'select'" v-bind="bind" v-model="values[field.key]" class="input">
            <option v-for="option in optionsOf(field)" :key="option.value" :value="option.value" :disabled="option.disabled">{{ option.label }}</option>
          </select>
          <textarea v-else-if="field.type === 'textarea'" v-bind="bind" v-model="values[field.key]" class="input h-28" :placeholder="field.placeholder" />
          <input v-else-if="field.type === 'number'" v-bind="bind" v-model.number="values[field.key]" type="number" class="input" :min="field.min" :max="field.max" :placeholder="field.placeholder" />
          <template v-else>
            <input v-bind="bind" v-model="values[field.key]" class="input" :placeholder="field.placeholder" :list="field.suggestions && `${bind.id}-list`" autocomplete="off" spellcheck="false" />
            <datalist v-if="field.suggestions" :id="`${bind.id}-list`">
              <option v-for="s in field.suggestions" :key="s" :value="s" />
            </datalist>
          </template>
        </Field>
      </template>
      <Notice v-if="moved.length" kind="warning" title="Somebody else changed this while it was open" role="alert">
        {{ moved.join(' ') }} Press {{ submitText }} again to replace that with yours.
      </Notice>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </form>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="submit" :form="id" class="btn btn-primary" :disabled="busy">{{ busy ? 'Saving…' : submitText }}</button>
    </template>
  </Modal>
</template>
