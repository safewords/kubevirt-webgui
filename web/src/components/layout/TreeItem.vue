<script setup lang="ts">
/** One line of the resource tree. The lines are siblings: how deep one is, `aria-level` says. */
import { computed } from 'vue'
import { faChevronRight, faCircle, faPause, faExclamation, faArrowRightArrowLeft, faStop } from '@fortawesome/free-solid-svg-icons'
import type { TreeNode } from '@/plugins/registry'

const props = defineProps<{
  node: TreeNode
  depth: number
  /** Whether its children are shown; without any it is neither. */
  open?: boolean
  place: [number, number]
  /** It leads to the page on screen. */
  selected: boolean
}>()
const emit = defineEmits<{ activate: []; toggle: [] }>()

const BADGES = {
  running: { icon: faCircle, class: 'text-ok text-[6px]', text: 'running' },
  paused: { icon: faPause, class: 'text-warn text-[7px]', text: 'paused' },
  error: { icon: faExclamation, class: 'text-bad text-[8px]', text: 'has a problem' },
  warning: { icon: faExclamation, class: 'text-warn text-[8px]', text: 'needs attention' },
  migrating: { icon: faArrowRightArrowLeft, class: 'text-info text-[7px]', text: 'migrating' },
  pending: { icon: faCircle, class: 'text-info text-[6px] animate-pulse', text: 'in progress' },
  stopped: { icon: faStop, class: 'text-fg-subtle text-[6px]', text: 'stopped' },
}
const badge = computed(() => props.node.badge && BADGES[props.node.badge])

function onClick(event: MouseEvent) {
  // The second click of a double-click on a heading would fold it back.
  if (props.node.to || event.detail < 2) emit('activate')
}
</script>

<template>
  <div
    role="treeitem"
    :aria-level="depth + 1"
    :aria-posinset="place[0]"
    :aria-setsize="place[1]"
    :aria-expanded="open"
    :aria-current="selected ? 'page' : undefined"
    class="flex h-[26px] cursor-pointer items-center gap-1.5 pr-2"
    :class="selected ? 'bg-selection font-medium text-fg shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-surface-3'"
    :style="{ paddingLeft: `${6 + depth * 14}px` }"
    :title="node.label"
    @click="onClick"
    @dblclick="node.to && open !== undefined && emit('toggle')"
  >
    <!-- For the mouse. The keyboard has the arrow keys, and is told by aria-expanded. -->
    <span class="-mx-1 flex size-6 shrink-0 items-center justify-center text-[9px] text-fg-subtle hover:text-fg" :class="open === undefined ? 'invisible' : ''" data-toggle @click.stop="emit('toggle')" @dblclick.stop>
      <Fa :icon="faChevronRight" class="transition-transform" :class="open ? 'rotate-90' : ''" />
    </span>
    <span class="relative flex size-4 shrink-0 items-center justify-center">
      <Fa :icon="node.icon" :class="node.iconClass ?? 'text-fg-muted'" />
      <span v-if="badge" class="absolute -right-1 -bottom-1 flex size-2.5 items-center justify-center rounded-full bg-surface-1">
        <Fa :icon="badge.icon" :class="badge.class" />
      </span>
    </span>
    <span class="truncate">{{ node.label }}</span>
    <span v-if="badge" class="sr-only">, {{ badge.text }}</span>
    <span v-if="node.hint" class="ml-auto truncate pl-2 text-[11px] text-fg-subtle"><span class="sr-only">, </span>{{ node.hint }}</span>
  </div>
</template>
