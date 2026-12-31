<script setup lang="ts">
import { computed } from 'vue'
import { faPuzzlePiece, faCircleCheck, faCircleMinus, faArrowsRotate } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { registry } from '@/plugins/registry'
import { gateway } from '@/api/gateway'
import LoadError from '@/components/ui/LoadError.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { useCluster } from '@/stores/cluster'
import { plural } from './helpers'

defineProps<{ ctx: ObjectContext }>()
const cluster = useCluster()
const backend = computed(() => (gateway.hello.value?.extensions ?? []).map((ext) => ({ ...ext, available: ext.requires.every((r) => cluster.has(r)) })))
const contributes = (id: string) => [plural(registry.panels.filter((x) => x.plugin === id).length, 'panel'), plural(registry.actions.filter((x) => x.plugin === id).length, 'action'), plural(registry.treeViews.filter((x) => x.plugin === id).length, 'view')].join(' · ')

// Integrations switch on and off by themselves within a minute of their CRDs
// being installed or removed; this looks now.
async function rescan() {
  await cluster.load(true)
}
</script>

<template>
  <div class="space-y-4 p-3">
    <section>
      <div class="mb-1 flex items-center gap-2">
        <h2 class="panel-title">Server extensions</h2>
        <button type="button" class="btn btn-sm ml-auto" :disabled="cluster.loading" @click="rescan"><Fa :icon="faArrowsRotate" :spin="cluster.loading" /> Re-scan cluster</button>
      </div>
      <LoadError v-if="cluster.error" class="mb-2" what="what the cluster offers" :error="cluster.error" @retry="rescan" />
      <p class="mb-2 text-fg-muted">Compiled into the server. Each adds gateway methods and topics; disable one with <code class="mono break-all">GUI_DISABLED_EXTENSIONS</code>.</p>
      <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div v-for="ext in backend" :key="ext.id" class="card min-w-0 p-3">
          <div class="flex flex-wrap items-center gap-2">
            <Fa :icon="faPuzzlePiece" class="text-accent" />
            <h3 class="font-semibold">{{ ext.name }}</h3>
            <span class="chip">{{ ext.version }}</span>
            <span class="ml-auto text-xs" :class="ext.available ? 'text-ok' : 'text-warn'">
              <Fa :icon="ext.available ? faCircleCheck : faCircleMinus" />
              {{ ext.available ? 'available' : 'cluster lacks its APIs' }}
            </span>
          </div>
          <p class="mt-1 text-fg-muted">{{ ext.description }}</p>
          <details class="mt-2 text-xs">
            <summary class="min-h-6 cursor-pointer text-fg-muted">{{ plural(ext.methods.length, 'method') }} · {{ plural(ext.topics.length, 'topic') }}<span class="sr-only"> of {{ ext.name }}</span></summary>
            <div class="mono mt-1 flex flex-wrap gap-1">
              <span v-for="m in ext.methods" :key="m" class="chip">{{ m }}</span>
              <span v-for="t in ext.topics" :key="t" class="chip bg-info/15 text-info">⇄ {{ t }}</span>
            </div>
            <div v-if="ext.requires.length" class="mt-1 break-words text-fg-muted">requires {{ ext.requires.join(', ') }}</div>
          </details>
        </div>
      </div>
    </section>
    <section>
      <h2 class="panel-title mb-1">Browser plugins</h2>
      <p class="mb-2 text-fg-muted">Screens, actions and tree views. Built-in plugins ship with the GUI; more load from <code class="mono break-all">GUI_PLUGIN_URLS</code>.</p>
      <ScrollArea label="Browser plugins">
        <table class="table-dense">
          <thead><tr><th scope="col">Plugin</th><th scope="col">Source</th><th scope="col">Status</th><th scope="col">Contributes</th><th scope="col">Description</th></tr></thead>
          <tbody>
            <tr v-for="p in registry.plugins" :key="p.id">
              <td class="font-medium">{{ p.name }} <span class="mono text-fg-muted">{{ p.id }}</span></td>
              <td>{{ p.source }}</td>
              <td class="max-w-80 whitespace-normal!" :class="p.active ? 'text-ok' : 'text-warn'">{{ p.active ? 'active' : p.error }}</td>
              <td class="text-fg-muted">{{ contributes(p.id) }}</td>
              <td class="min-w-60 whitespace-normal! text-fg-muted">{{ p.description }}</td>
            </tr>
          </tbody>
        </table>
      </ScrollArea>
    </section>
  </div>
</template>
