<script setup lang="ts">
/** Edit one structured field (affinity, tolerations, …) as YAML. */
import { ref } from 'vue'
import { dump } from 'js-yaml'
import { loadYaml, vNamed } from './yaml'
import { faFileCode } from '@fortawesome/free-solid-svg-icons'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import YamlEditor from '@/components/common/YamlEditor.vue'
import { useSaving } from './saving'

const props = defineProps<{
  title: string
  description: string
  /** The field as it is now. */
  current: () => unknown
  /** What is wrong with a document of the wrong shape. */
  check: (value: unknown) => string | null
  /** Receives the parsed value, or `null` for an empty document. */
  submit: (value: unknown) => Promise<unknown>
}>()
const emit = defineEmits<{ close: [result?: boolean] }>()

const written = () => {
  const value = props.current() ?? null
  return value === null ? '' : dump(value, { lineWidth: 120, noRefs: true })
}
const opened = ref(written())
const text = ref(opened.value)
const moved = ref(false)
const { busy, error, saving } = useSaving()

async function save() {
  const now = written()
  moved.value = now !== opened.value
  opened.value = now
  if (moved.value) return
  const saved = await saving(async () => {
    const value = loadYaml(text.value)
    const problem = value === null ? null : props.check(value)
    if (problem) throw new Error(problem)
    await props.submit(value)
  })
  if (saved) emit('close', true)
}
</script>

<template>
  <Modal :title="title" :icon="faFileCode" width="720px" :closable="!busy" @close="emit('close')">
    <p class="mb-2 text-fg-muted">{{ description }}</p>
    <div v-named="title" class="h-[46vh]">
      <YamlEditor v-model="text" :label="title" />
    </div>
    <Notice v-if="moved" kind="warning" class="mt-3" title="Somebody else changed this while it was open" role="alert">
      Press Save again to replace it with what is written here. It is now:
      <pre class="mono mt-1 max-h-32 overflow-auto text-xs whitespace-pre-wrap" tabindex="0">{{ opened || 'empty' }}</pre>
    </Notice>
    <Notice v-if="error" kind="error" class="mt-3" role="alert">{{ error }}</Notice>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy" @click="save">{{ busy ? 'Saving…' : 'Save' }}</button>
    </template>
  </Modal>
</template>
