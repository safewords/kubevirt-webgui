<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { faListCheck, faStop } from '@fortawesome/free-solid-svg-icons'
import Modal from '@/components/ui/Modal.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import TaskProgress from '@/components/common/TaskProgress.vue'
import { useTasks } from '@/stores/tasks'
import { run } from '@/services/dialogs'
import { dateTime, duration, time } from '@/util/format'
import type { RpcError } from '@/api/gateway'
import { useNow } from './now'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ close: [] }>()
const tasks = useTasks()
const error = ref<RpcError | null>(null)
const tab = ref<'output' | 'status'>('output')
const stopping = ref(false)

const task = computed(() => tasks.byId.get(props.id))
const log = computed(() => tasks.logs.get(props.id))
const running = computed(() => task.value?.status === 'running')
const now = useNow(() => running.value)

async function read() {
  error.value = null
  try {
    await tasks.loadLog(props.id)
  } catch (e) {
    error.value = e as RpcError
  }
}
onMounted(read)

async function stop() {
  stopping.value = true
  await run(`Stop ${task.value!.description}`, () => tasks.stopTask(props.id), { quiet: true })
  stopping.value = false
}

// Follow the output, unless someone scrolled up to read.
const lines = ref<HTMLElement | null>(null)
watch(
  () => [log.value?.length, tab.value],
  async () => {
    const box = lines.value?.parentElement
    const following = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40
    await nextTick()
    if (following && lines.value) lines.value.parentElement!.scrollTop = lines.value.scrollHeight
  },
)
const tone = (text: string) => (text.startsWith('TASK ERROR') ? 'text-bad' : text.startsWith('TASK OK') ? 'text-ok' : '')
</script>

<template>
  <Modal :title="`Task viewer: ${task?.description ?? id}`" :icon="faListCheck" width="860px" @close="emit('close')">
    <div class="mb-3 flex items-center gap-2">
      <button v-for="t in (['output', 'status'] as const)" :key="t" type="button" class="btn btn-sm" :class="tab === t ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="tab === t" @click="tab = t">{{ t === 'output' ? 'Output' : 'Status' }}</button>
      <button v-if="running" type="button" class="btn btn-sm btn-danger ml-auto" :disabled="stopping" @click="stop"><Fa :icon="faStop" /> {{ stopping ? 'Stopping…' : 'Stop' }}</button>
    </div>
    <TaskProgress v-if="running && task!.progress" :progress="task!.progress" class="mb-3" />
    <LoadError v-if="error && !log" what="this task" :error="error" @retry="read" />
    <Notice v-else-if="!log" kind="loading">Reading the task…</Notice>
    <ScrollArea v-else-if="tab === 'output'" label="Output of the task" class="h-[52vh] bg-surface-0! p-3 font-mono text-[12px] leading-relaxed">
      <div ref="lines">
        <div v-for="(line, i) in log" :key="i" class="break-words whitespace-pre-wrap">
          <span class="text-fg-subtle">{{ time(line.ts) }}</span>
          <!-- The template compiler drops a space at the start of an element. -->
          <span :class="tone(line.text)">{{ ` ${line.text}` }}</span>
        </div>
        <div v-if="running" class="mt-1 animate-pulse text-fg-subtle">…</div>
      </div>
    </ScrollArea>
    <dl v-else-if="task" class="kv max-sm:grid-cols-1">
      <dt>Status</dt>
      <dd>{{ task.status }}{{ task.message ? `: ${task.message}` : '' }}</dd>
      <dt>Type</dt>
      <dd class="mono">{{ task.kind }}</dd>
      <dt>Target</dt>
      <dd>{{ task.target.kind }} {{ task.target.namespace ? `${task.target.namespace}/` : '' }}{{ task.target.name }}</dd>
      <dt>User</dt>
      <dd class="mono break-all">{{ task.user }}</dd>
      <dt>Started</dt>
      <dd>{{ dateTime(task.startedAt) }}</dd>
      <dt>Duration</dt>
      <dd>{{ duration(Math.max(0, (task.endedAt ?? now) - task.startedAt)) }}</dd>
      <dt>Unique task ID</dt>
      <dd class="mono break-all">{{ task.id }}</dd>
    </dl>
  </Modal>
</template>
