<script setup lang="ts">
/** What every console has around it: its state, connecting again, a window of its own, the full screen, and a way out by keyboard. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { faCompress, faExpand, faPlug, faRotateRight, faUpRightFromSquare } from '@fortawesome/free-solid-svg-icons'
import type { ConsoleStatus } from './useConsole'

const props = defineProps<{
  kind: 'vnc' | 'serial'
  /** "noVNC". */
  tool: string
  namespace: string
  name: string
  status: ConsoleStatus
  /** Why it is not connected, unless the console says so itself. */
  message?: string
  standalone: boolean
}>()
const emit = defineEmits<{ connect: [] }>()
/** Something to tell that is no reason to disconnect. */
const note = defineModel<string>('note', { default: '' })

const root = ref<HTMLElement | null>(null)
const connectButton = ref<HTMLButtonElement | null>(null)
const isFull = ref(false)
const canFill = document.fullscreenEnabled
const dot = computed(() => ({ connected: 'bg-ok', connecting: 'bg-info animate-pulse', disconnected: 'bg-fg-subtle', error: 'bg-bad' })[props.status])

function connect() {
  note.value = ''
  emit('connect')
}

function fullscreen() {
  note.value = ''
  if (isFull.value) void document.exitFullscreen()
  else root.value!.requestFullscreen().catch(() => (note.value = 'The browser did not allow the full screen.'))
}
const onFullscreen = () => (isFull.value = document.fullscreenElement === root.value)
onMounted(() => document.addEventListener('fullscreenchange', onFullscreen))
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreen))

function popout() {
  const { kind, namespace, name } = props
  const size = kind === 'vnc' ? 'width=1100,height=760' : 'width=980,height=640'
  const opened = window.open(`/console/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}?kind=${kind}`, `${kind}-${namespace}-${name}`, size)
  note.value = opened ? '' : 'The browser blocked the new window. Allow pop-ups for this site and try again.'
}

/** A console takes every key, Tab and Escape too. This one is ours. */
function onKey(event: KeyboardEvent) {
  if (event.key !== 'F6' || !event.shiftKey) return
  event.preventDefault()
  event.stopPropagation()
  connectButton.value!.focus()
}
</script>

<template>
  <div ref="root" class="flex h-full min-h-0 flex-col bg-[#121417]">
    <div class="flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-surface-1 px-2 py-1">
      <span class="mr-2 flex items-center gap-1.5 text-xs">
        <span class="size-2 rounded-full" :class="dot" />
        <span class="text-fg-muted" role="status">{{ tool }} · {{ status }}</span>
      </span>
      <slot name="tools" />
      <div class="ml-auto flex flex-wrap items-center gap-1.5">
        <span class="hidden text-xs text-fg-subtle sm:inline">Shift+F6 leaves the console</span>
        <button ref="connectButton" class="btn btn-sm" @click="connect"><Fa :icon="status === 'connected' ? faRotateRight : faPlug" /> {{ status === 'connected' ? 'Reconnect' : 'Connect' }}</button>
        <button v-if="!standalone" class="btn btn-sm" title="Open in a new window" aria-label="Open in a new window" @click="popout"><Fa :icon="faUpRightFromSquare" /></button>
        <button v-if="canFill" class="btn btn-sm" :title="isFull ? 'Leave full screen' : 'Full screen'" :aria-label="isFull ? 'Leave full screen' : 'Full screen'" @click="fullscreen"><Fa :icon="isFull ? faCompress : faExpand" /></button>
      </div>
    </div>
    <div v-if="message || note" class="shrink-0 border-b border-line bg-surface-2 px-3 py-2 break-words text-fg" role="alert">{{ message || note }}</div>
    <div class="relative min-h-0 flex-1" @keydown.capture="onKey"><slot /></div>
  </div>
</template>
