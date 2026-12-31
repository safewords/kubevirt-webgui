<script setup lang="ts">
/** Asks for one piece of text. */
import { ref } from 'vue'
import { faPen } from '@fortawesome/free-solid-svg-icons'
import Field from './Field.vue'
import Modal from './Modal.vue'

const props = defineProps<{ title: string; label: string; hint?: string; confirmText: string; value?: string; multiline?: boolean }>()
const emit = defineEmits<{ close: [result?: string] }>()
const text = ref(props.value ?? '')

function submit() {
  if (text.value) emit('close', text.value)
}
</script>

<template>
  <Modal :title="title" :icon="faPen" width="480px" @close="emit('close')">
    <Field v-slot="field" :label="label" :hint="hint">
      <textarea v-if="multiline" v-bind="field" v-model="text" class="input h-32 py-1" spellcheck="false" />
      <input v-else v-bind="field" v-model="text" class="input" autocomplete="off" spellcheck="false" @keydown.enter="submit" />
    </Field>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="!text" @click="submit">{{ confirmText }}</button>
    </template>
  </Modal>
</template>
