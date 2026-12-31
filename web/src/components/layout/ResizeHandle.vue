<script setup lang="ts">
/** The edge of a pane: drag it, or focus it and use the arrow keys. */
import { computed, onUnmounted } from 'vue'

const props = defineProps<{
  label: string
  /** The edge that moves: the pane's right one, or its top one. */
  edge: 'right' | 'top'
  min: number
  max: number
}>()
const size = defineModel<number>({ required: true })

const across = computed(() => props.edge === 'right')
const set = (value: number) => (size.value = Math.round(Math.max(props.min, Math.min(props.max, value))))

let drag: AbortController | undefined
function start(event: PointerEvent) {
  if (event.button) return
  const [from, before] = [across.value ? event.clientX : event.clientY, size.value]
  drag?.abort()
  drag = new AbortController()
  const { signal } = drag
  window.addEventListener('pointermove', (e) => set(before + (across.value ? e.clientX - from : from - e.clientY)), { signal })
  for (const end of ['pointerup', 'pointercancel']) window.addEventListener(end, () => drag!.abort(), { signal })
}
onUnmounted(() => drag?.abort())

function onKey(event: KeyboardEvent) {
  const to: Record<string, number> = { [across.value ? 'ArrowRight' : 'ArrowUp']: size.value + 16, [across.value ? 'ArrowLeft' : 'ArrowDown']: size.value - 16, Home: props.min, End: props.max }
  if (!(event.key in to)) return
  event.preventDefault()
  set(to[event.key])
}
</script>

<template>
  <div
    role="separator"
    tabindex="0"
    :aria-label="label"
    :aria-orientation="across ? 'vertical' : 'horizontal'"
    :aria-valuenow="Math.round(size)"
    :aria-valuemin="min"
    :aria-valuemax="Math.round(max)"
    class="absolute z-[2] touch-none hover:bg-accent/40 focus-visible:bg-accent/40"
    :class="across ? 'inset-y-0 -right-1 w-1.5 cursor-col-resize' : 'inset-x-0 -top-1 h-1.5 cursor-row-resize'"
    @pointerdown.prevent="start"
    @keydown="onKey"
  />
</template>
