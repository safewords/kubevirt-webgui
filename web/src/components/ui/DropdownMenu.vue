<script setup lang="ts">
import { nextTick, onUnmounted, ref, useId, watch } from 'vue'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'

export interface MenuItem {
  id: string
  title: string
  icon?: IconDefinition
  disabled?: boolean
  danger?: boolean
  divider?: boolean
  hint?: string
  run: () => void
}

const props = withDefaults(
  defineProps<{
    items: MenuItem[]
    title?: string
    icon?: IconDefinition
    /** A split button: clicking the label runs the first item. */
    split?: boolean
    align?: 'left' | 'right'
    buttonClass?: string
    disabled?: boolean
  }>(),
  { align: 'left', buttonClass: '' },
)

const id = useId()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const toggler = ref<HTMLButtonElement | null>(null)

/** How far the menu moves sideways to stay on the screen. */
const shift = ref(0)
const panel = ref<HTMLElement | null>(null)
const MARGIN = 8

function place() {
  shift.value = 0
  void nextTick(() => {
    if (!panel.value) return
    const { left, right } = panel.value.getBoundingClientRect()
    const over = right + MARGIN - document.documentElement.clientWidth
    shift.value = over > 0 ? -over : Math.max(0, MARGIN - left)
  })
}

function onDocument(event: MouseEvent) {
  if (!root.value!.contains(event.target as Node)) close()
}
function close() {
  open.value = false
  document.removeEventListener('mousedown', onDocument)
  window.removeEventListener('resize', place)
}
function toggle() {
  if (open.value) return close()
  open.value = true
  document.addEventListener('mousedown', onDocument)
  window.addEventListener('resize', place)
  place()
}
// Its entries would still work: "Ctrl+Alt+Del" into a console that is gone.
watch(
  () => props.disabled,
  (disabled) => disabled && close(),
)
/** Focus went somewhere else by keyboard: an open menu would only cover it. */
function onFocusOut(event: FocusEvent) {
  if (open.value && event.relatedTarget && !root.value!.contains(event.relatedTarget as Node)) close()
}
function onEscape(event: KeyboardEvent) {
  if (!open.value) return
  // The menu closes, not the dialog it is in.
  event.preventDefault()
  event.stopPropagation()
  close()
  toggler.value!.focus()
}
function choose(item: MenuItem) {
  close()
  // The entry is about to vanish. A dialog it opens gives focus back to this.
  if (panel.value?.contains(document.activeElement)) toggler.value!.focus()
  item.run()
}
onUnmounted(close)
</script>

<template>
  <div ref="root" class="relative inline-flex" @keydown.esc="onEscape" @focusout="onFocusOut">
    <template v-if="split && props.items.length">
      <button type="button" class="btn rounded-r-none" :class="buttonClass" :disabled="disabled || props.items[0].disabled" @click="choose(props.items[0])">
        <Fa v-if="icon" :icon="icon" />
        <span>{{ title ?? props.items[0].title }}</span>
      </button>
      <button ref="toggler" type="button" class="btn rounded-l-none border-l-0 px-1.5" :class="buttonClass" :disabled="disabled" :aria-label="`More ${title ?? props.items[0].title} actions`" :aria-expanded="open" :aria-controls="open ? id : undefined" data-split-toggle @click="toggle">
        <Fa :icon="faChevronDown" class="text-[10px]" />
      </button>
    </template>
    <button v-else ref="toggler" type="button" class="btn min-w-0" :class="buttonClass" :disabled="disabled" :aria-expanded="open" :aria-controls="open ? id : undefined" @click="toggle">
      <Fa v-if="icon" :icon="icon" />
      <span v-if="title">{{ title }}</span>
      <slot name="button" />
      <Fa :icon="faChevronDown" class="text-[10px] opacity-70" />
    </button>
    <div
      v-if="open"
      :id="id"
      ref="panel"
      :style="shift ? { translate: `${shift}px` } : undefined"
      class="card absolute top-full z-40 mt-1 max-h-[70dvh] w-max max-w-[calc(100vw-2rem)] min-w-[190px] overflow-y-auto py-1 shadow-xl shadow-black/30"
      :class="align === 'right' ? 'right-0' : 'left-0'"
    >
      <template v-for="item in props.items" :key="item.id">
        <div v-if="item.divider" class="my-1 border-t border-line" />
        <button
          type="button"
          class="flex w-full items-center gap-2.5 px-3 py-1.5 text-left enabled:hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-40"
          :class="item.danger ? 'text-bad' : ''"
          :disabled="item.disabled"
          @click="choose(item)"
        >
          <Fa v-if="item.icon" :icon="item.icon" class="w-4 opacity-80" />
          <span class="flex-1">{{ item.title }}</span>
          <span v-if="item.hint" class="text-xs text-fg-subtle">{{ item.hint }}</span>
        </button>
      </template>
      <slot />
    </div>
  </div>
</template>
