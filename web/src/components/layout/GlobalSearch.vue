<script setup lang="ts">
/** Search every object the tree knows about — Proxmox's header search. */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'
import { registry, type TreeNode } from '@/plugins/registry'
import { refKey, routeTo } from '@/util/nav'

const SHOWN = 12

const router = useRouter()
const id = useId()
const query = ref('')
const focused = ref(false)
const at = ref(0)

const words = computed(() => query.value.trim().toLowerCase())
const open = computed(() => focused.value && !!words.value)

/** Every object once, by its key. */
const all = computed(() => {
  const out = new Map<string, TreeNode>()
  const walk = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.to?.name && !out.has(refKey(node.to))) out.set(refKey(node.to), node)
      if (node.children) walk(node.children)
    }
  }
  if (open.value) walk((registry.treeViews.find((v) => v.id === 'type') ?? registry.treeViews[0])?.build() ?? [])
  return [...out.values()].map((node) => ({ node, text: [node.label, node.hint, node.to!.namespace, ...(node.tags ?? [])].join(' ').toLowerCase() }))
})
const matches = computed(() => all.value.filter(({ text }) => text.includes(words.value)).map(({ node }) => node))
const results = computed(() => matches.value.slice(0, SHOWN))
// The list can get shorter while someone is in it.
const active = computed(() => Math.min(at.value, results.value.length - 1))

const list = ref<HTMLElement | null>(null)
watch(active, async () => {
  await nextTick()
  list.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
})

function go(node: TreeNode) {
  router.push(routeTo(node.to!, node.to!.panel))
  query.value = ''
}

function onKey(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'ArrowDown') at.value = Math.min(results.value.length - 1, active.value + 1)
  else if (event.key === 'ArrowUp') at.value = Math.max(0, active.value - 1)
  else if (event.key === 'Enter' && results.value.length) go(results.value[active.value])
  else if (event.key === 'Escape') query.value = ''
  else return
  event.preventDefault()
}
</script>

<template>
  <div class="relative" role="search">
    <Fa :icon="faMagnifyingGlass" class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-fg-subtle" />
    <input
      v-model="query"
      class="input h-8 pl-8"
      placeholder="Search VMs, nodes, disks, namespaces…"
      aria-label="Search VMs, nodes, disks and namespaces"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open && !!results.length"
      :aria-controls="open && results.length ? id : undefined"
      :aria-activedescendant="open && results.length ? `${id}-${active}` : undefined"
      autocomplete="off"
      spellcheck="false"
      @focus="focused = true"
      @blur="focused = false"
      @input="at = 0"
      @keydown="onKey"
    />
    <!-- mousedown: the field keeps the focus, so the list is still there for the click. -->
    <div v-show="open" class="card absolute top-full right-0 left-0 z-40 mt-1 max-h-96 overflow-auto py-1 shadow-xl shadow-black/30" @mousedown.prevent>
      <div v-if="open && results.length" :id="id" ref="list" role="listbox" aria-label="Found">
        <div
          v-for="(node, index) in results"
          :id="`${id}-${index}`"
          :key="node.key"
          role="option"
          :aria-selected="index === active"
          class="flex min-h-8 cursor-pointer items-center gap-2 px-3 py-1.5"
          :class="index === active ? 'bg-surface-3' : 'hover:bg-surface-3'"
          @click="go(node)"
        >
          <Fa :icon="node.icon" class="w-4" :class="node.iconClass ?? 'text-fg-muted'" />
          <span class="truncate">{{ node.label }}</span>
          <span class="ml-auto truncate text-xs text-fg-subtle">{{ node.to!.kind }}{{ node.to!.namespace ? ` · ${node.to!.namespace}` : '' }}</span>
        </div>
      </div>
      <p role="status" class="px-3 text-xs text-fg-muted" :class="open && (!results.length || matches.length > SHOWN) ? 'py-1.5' : 'sr-only'">
        <template v-if="open && !results.length">Nothing here is called “{{ query.trim() }}”.</template>
        <template v-else-if="open && matches.length > SHOWN">{{ matches.length - SHOWN }} more. Type more of the name to find them.</template>
        <template v-else-if="open">{{ results.length }} found</template>
      </p>
    </div>
  </div>
</template>
