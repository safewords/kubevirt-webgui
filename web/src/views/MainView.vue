<script setup lang="ts">
import { computed, nextTick, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppHeader from '@/components/layout/AppHeader.vue'
import ResourceTree from '@/components/layout/ResourceTree.vue'
import ResizeHandle from '@/components/layout/ResizeHandle.vue'
import ObjectView from '@/components/layout/ObjectView.vue'
import TaskPanel from '@/components/layout/TaskPanel.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import { useNarrow } from '@/components/layout/viewport'
import { useUi } from '@/stores/ui'
import { useCluster } from '@/stores/cluster'
import { useTasks } from '@/stores/tasks'
import { useInventory } from '@/plugins/core/inventory'
import { focusHeading } from '@/services/page'
import { registry } from '@/plugins/registry'

const route = useRoute()
const ui = useUi()
const cluster = useCluster()
const tasks = useTasks()
const narrow = useNarrow()

// The inventory feeds the tree, search and summaries.
useInventory()

onMounted(() => tasks.start())

const ready = computed(() => !!cluster.discovery && registry.plugins.some((p) => p.id === 'core'))
// Someone who just signed in is on the heading of the wait: take them along.
watch(ready, async () => {
  if (document.activeElement?.tagName !== 'H1') return
  await nextTick()
  focusHeading()
})

const target = computed(() => {
  const { kind = 'datacenter', name, namespace, panel } = route.params as Record<string, string | undefined>
  return { kind, name, namespace, panel }
})
</script>

<template>
  <div class="flex h-full flex-col">
    <AppHeader />
    <!-- Read once already: what is on screen still holds, so it stays. -->
    <div v-if="cluster.error && ready" class="border-b border-line p-2">
      <LoadError what="the cluster again" :error="cluster.error" @retry="cluster.load()" />
    </div>
    <div class="flex min-h-0 flex-1">
      <aside v-if="!narrow" class="relative shrink-0 border-r border-line" :style="{ width: `${ui.treeWidth}px` }">
        <ResourceTree />
        <ResizeHandle v-model="ui.treeWidth" label="Width of the resource tree" edge="right" :min="200" :max="520" />
      </aside>
      <div class="min-w-0 flex-1">
        <ObjectView v-if="ready" v-bind="target" :key="`${target.kind}/${target.namespace ?? ''}/${target.name ?? ''}`" />
        <main v-else class="p-4">
          <h1 class="sr-only">{{ cluster.error ? 'The cluster could not be read' : 'Reading the cluster' }}</h1>
          <LoadError v-if="cluster.error" what="the cluster" :error="cluster.error" @retry="cluster.load()" />
          <Notice v-else kind="loading">Reading the cluster…</Notice>
        </main>
      </div>
    </div>
    <TaskPanel />
  </div>
</template>
