<script setup lang="ts">
import { computed, reactive, ref, useId } from 'vue'
import { faTriangleExclamation, faCircleQuestion } from '@fortawesome/free-solid-svg-icons'
import Modal from './Modal.vue'

const props = defineProps<{
  title: string
  message: string
  confirmText?: string
  danger?: boolean
  typeToConfirm?: string
  options?: Array<{ key: string; label: string; default?: boolean; hint?: string }>
}>()
const emit = defineEmits<{ close: [result?: { options: Record<string, boolean> }] }>()

const id = useId()
const typed = ref('')
const values = reactive<Record<string, boolean>>(Object.fromEntries((props.options ?? []).map((o) => [o.key, !!o.default])))
const ready = computed(() => !props.typeToConfirm || typed.value.trim() === props.typeToConfirm)

function submit() {
  if (ready.value) emit('close', { options: { ...values } })
}
</script>

<template>
  <Modal :title="title" :icon="danger ? faTriangleExclamation : faCircleQuestion" width="480px" @close="emit('close')">
    <p class="break-words whitespace-pre-line text-fg">{{ message }}</p>
    <div v-if="options?.length" class="mt-3 space-y-2">
      <label v-for="option in options" :key="option.key" class="flex items-start gap-2">
        <input v-model="values[option.key]" type="checkbox" class="mt-0.5 accent-[var(--accent)]" />
        <span>
          <span class="block">{{ option.label }}</span>
          <span v-if="option.hint" class="block text-xs text-fg-muted">{{ option.hint }}</span>
        </span>
      </label>
    </div>
    <div v-if="typeToConfirm" class="mt-4">
      <label class="label" :for="id">Type <span class="mono break-all text-fg">{{ typeToConfirm }}</span> to confirm</label>
      <input :id="id" v-model="typed" class="input" autocomplete="off" spellcheck="false" autofocus @keydown.enter="submit" />
    </div>
    <template #footer>
      <!-- The safe button first, so Enter pressed out of habit destroys nothing. -->
      <button type="button" class="btn" :autofocus="danger && !typeToConfirm" @click="emit('close')">Cancel</button>
      <button type="button" class="btn" :class="danger ? 'btn-danger' : 'btn-primary'" :disabled="!ready" :autofocus="!danger && !typeToConfirm" @click="submit">
        {{ confirmText ?? 'Confirm' }}
      </button>
    </template>
  </Modal>
</template>
