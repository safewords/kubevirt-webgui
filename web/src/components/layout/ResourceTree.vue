<script setup lang="ts">
import { computed, effectScope, nextTick, onScopeDispose, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { registry, byOrder, type TreeNode } from '@/plugins/registry'
import { useUi } from '@/stores/ui'
import { useCluster } from '@/stores/cluster'
import { refKey, routeTo } from '@/util/nav'
import TreeItem from './TreeItem.vue'

const emit = defineEmits<{ navigate: [] }>()
const ui = useUi()
const route = useRoute()
const router = useRouter()

const cluster = useCluster()
const views = computed(() => registry.treeViews.filter((v) => !v.requires || v.requires.every((r) => cluster.has(r))).sort(byOrder))
const view = computed(() => views.value.find((v) => v.id === ui.treeView) ?? views.value[0])

// Each view's live data is set up once and kept, so switching views is instant.
const scopes = new Map<string, ReturnType<typeof effectScope>>()
watch(
  [view, views],
  ([v]) => {
    // A view whose plugin was withdrawn has to be set up again if it comes back.
    for (const [id, scope] of scopes) {
      if (views.value.some((other) => other.id === id)) continue
      scope.stop()
      scopes.delete(id)
    }
    if (!v?.setup || scopes.has(v.id)) return
    const scope = effectScope(true)
    scope.run(() => v.setup!())
    scopes.set(v.id, scope)
  },
  { immediate: true },
)
onScopeDispose(() => scopes.forEach((s) => s.stop()))

const nodes = computed(() => view.value?.build() ?? [])

const selectedKey = computed(() => {
  const { kind, namespace, name } = route.params as Record<string, string | undefined>
  return refKey(route.name === 'datacenter' ? { kind: 'datacenter' } : { kind: kind!, namespace, name })
})

// --- the keyboard: one tab stop, arrows inside, as a screen reader says of a tree ---

interface Visible {
  node: TreeNode
  depth: number
  parent?: string
  open?: boolean
  /** Its place among its siblings, and how many they are. */
  place: [number, number]
}
const visible = computed(() => {
  const out: Visible[] = []
  const walk = (list: TreeNode[], depth: number, parent?: string) => {
    list.forEach((node, index) => {
      const open = node.children?.length ? ui.isOpen(node.key, depth) : undefined
      out.push({ node, depth, parent, open, place: [index + 1, list.length] })
      if (open) walk(node.children!, depth + 1, node.key)
    })
  }
  walk(nodes.value, 0)
  return out
})

const id = useId()
const root = ref<HTMLElement | null>(null)
/** Where the keyboard is. Until it has been somewhere: at the page on screen. */
const at = ref<string | null>(null)
watch(selectedKey, () => (at.value = null))
const current = computed(
  () => (visible.value.find((v) => v.node.key === at.value) ?? visible.value.find((v) => v.node.to && refKey(v.node.to) === selectedKey.value) ?? visible.value[0])?.node.key,
)

function focus(item: Visible | undefined) {
  if (!item) return
  at.value = item.node.key
  document.getElementById(`${id}-${item.node.key}`)!.focus()
}

// The item that has the focus can go, with its machine or when its branch is
// folded: the closest one above takes over.
watch(visible, async (now, before) => {
  const left = new Set(now.map((v) => v.node.key))
  if (at.value === null || left.has(at.value) || !root.value?.contains(document.activeElement)) return
  const above = before.slice(0, before.findIndex((v) => v.node.key === at.value)).findLast((v) => left.has(v.node.key))
  await nextTick()
  focus(above)
})

function activate({ node, depth, open }: Visible) {
  if (node.to) {
    router.push(routeTo(node.to, node.to.panel))
    emit('navigate')
  } else if (open !== undefined) ui.toggle(node.key, depth)
}

let typed = ''
let typedAt = 0
function typeAhead(key: string, index: number) {
  if (Date.now() - typedAt > 700) typed = ''
  typedAt = Date.now()
  typed += key.toLowerCase()
  // The same letter again goes on to the next one that starts with it.
  const text = [...typed].every((letter) => letter === typed[0]) ? typed[0] : typed
  const after = [...visible.value.slice(index + (text.length === 1 ? 1 : 0)), ...visible.value.slice(0, index + 1)]
  focus(after.find((v) => v.node.label.toLowerCase().startsWith(text)))
}

function onKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const list = visible.value
  const index = list.findIndex((v) => v.node.key === current.value)
  const item = list[index]
  switch (event.key) {
    case 'ArrowDown':
      focus(list[index + 1])
      break
    case 'ArrowUp':
      focus(list[index - 1])
      break
    case 'Home':
      focus(list[0])
      break
    case 'End':
      focus(list.at(-1))
      break
    case 'ArrowRight':
      if (item.open) focus(list[index + 1])
      else if (item.open === false) ui.toggle(item.node.key, item.depth, true)
      break
    case 'ArrowLeft':
      if (item.open) ui.toggle(item.node.key, item.depth, false)
      else focus(list.find((v) => v.node.key === item.parent))
      break
    case 'Enter':
    case ' ':
      activate(item)
      break
    default:
      if (event.key.length !== 1) return
      typeAhead(event.key, index)
  }
  event.preventDefault()
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-surface-1">
    <div class="flex h-9 shrink-0 items-center gap-2 border-b border-line px-2">
      <select :value="view?.id" class="input h-7 flex-1" aria-label="Tree view" @change="ui.treeView = ($event.target as HTMLSelectElement).value">
        <option v-for="v in views" :key="v.id" :value="v.id">{{ v.title }}</option>
      </select>
    </div>
    <nav class="min-h-0 flex-1 overflow-auto py-1 select-none" aria-label="Resources">
      <div v-if="nodes.length" ref="root" role="tree" :aria-label="view.title" @keydown="onKey">
        <TreeItem
          v-for="item in visible"
          :id="`${id}-${item.node.key}`"
          :key="item.node.key"
          v-bind="item"
          :selected="!!item.node.to && refKey(item.node.to) === selectedKey"
          :tabindex="current === item.node.key ? 0 : -1"
          @activate="activate(item)"
          @toggle="ui.toggle(item.node.key, item.depth)"
          @focus="at = item.node.key"
        />
      </div>
    </nav>
  </div>
</template>
