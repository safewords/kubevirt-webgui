<script setup lang="ts">
import { computed } from 'vue'
import { faChevronRight, faCircle, faPause, faExclamation, faArrowRightArrowLeft, faStop } from '@fortawesome/free-solid-svg-icons'
import type { TreeNode } from '@/plugins/registry'
import { useUi } from '@/stores/ui'
import { refKey } from '@/util/nav'

const props = defineProps<{
  node: TreeNode
  depth: number
  /** The object of the page on screen, as `refKey` writes it. */
  selected: string
  /** The one item the Tab key stops at. */
  current?: string
  /** What the items' ids start with. */
  id: string
}>()
const emit = defineEmits<{ activate: [item: { node: TreeNode; depth: number }]; focused: [key: string] }>()
const ui = useUi()

const hasChildren = computed(() => !!props.node.children?.length)
const open = computed(() => ui.isOpen(props.node.key, props.depth))
const isSelected = computed(() => !!props.node.to && refKey(props.node.to) === props.selected)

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
  if (props.node.to || event.detail < 2) emit('activate', { node: props.node, depth: props.depth })
}
</script>

<template>
  <div
    :id="`${id}-${node.key}`"
    role="treeitem"
    :tabindex="current === node.key ? 0 : -1"
    :aria-label="[node.label, badge?.text, node.hint].filter(Boolean).join(', ')"
    :aria-level="depth + 1"
    :aria-expanded="hasChildren ? open : undefined"
    :aria-current="isSelected ? 'page' : undefined"
    class="outline-none! focus-visible:[&>div:first-child]:outline-2 focus-visible:[&>div:first-child]:-outline-offset-2 focus-visible:[&>div:first-child]:outline-accent"
    @focus="emit('focused', node.key)"
  >
    <div
      class="flex h-[26px] cursor-pointer items-center gap-1.5 pr-2"
      :class="isSelected ? 'bg-selection font-medium text-fg shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-surface-3'"
      :style="{ paddingLeft: `${6 + depth * 14}px` }"
      :title="node.label"
      @click="onClick"
      @dblclick="node.to && hasChildren && ui.toggle(node.key, depth)"
    >
      <!-- For the mouse. The keyboard has the arrow keys, and is told by aria-expanded. -->
      <span
        class="-mx-1 flex size-6 shrink-0 items-center justify-center text-[9px] text-fg-subtle hover:text-fg"
        :class="hasChildren ? '' : 'invisible'"
        data-toggle
        @click.stop="ui.toggle(node.key, depth)"
        @dblclick.stop
      >
        <Fa :icon="faChevronRight" class="transition-transform" :class="open ? 'rotate-90' : ''" />
      </span>
      <span class="relative flex size-4 shrink-0 items-center justify-center">
        <Fa :icon="node.icon" :class="node.iconClass ?? 'text-fg-muted'" />
        <span v-if="badge" class="absolute -right-1 -bottom-1 flex size-2.5 items-center justify-center rounded-full bg-surface-1">
          <Fa :icon="badge.icon" :class="badge.class" />
        </span>
      </span>
      <span class="truncate">{{ node.label }}</span>
      <span v-if="node.hint" class="ml-auto truncate pl-2 text-[11px] text-fg-subtle">{{ node.hint }}</span>
    </div>
    <div v-if="hasChildren && open" role="group">
      <TreeItem
        v-for="child in node.children"
        :id="id"
        :key="child.key"
        :node="child"
        :depth="depth + 1"
        :selected="selected"
        :current="current"
        @activate="emit('activate', $event)"
        @focused="emit('focused', $event)"
      />
    </div>
  </div>
</template>
