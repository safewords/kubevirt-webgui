<script setup lang="ts">
/** The log of the CDI worker pod (importer, upload server or clone) while a disk fills. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { faRotate, faPause, faPlay } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { useWatch } from '@/stores/watch'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'

const props = defineProps<{ ctx: ObjectContext }>()
const pods = useWatch(() => ({ apiVersion: 'v1', resource: 'pods', namespace: props.ctx.namespace, labelSelector: 'app=containerized-data-importer' }))

const pvcUid = computed(() => props.ctx.object?.metadata.uid ?? '')
const workers = computed(() =>
  pods.items.value
    .filter((p: KObject) => {
      const n = p.metadata.name
      return (
        n === `importer-${props.ctx.name}` ||
        n === `cdi-upload-${props.ctx.name}` ||
        n.startsWith(`importer-${props.ctx.name}-`) ||
        (!!pvcUid.value && n.includes(pvcUid.value)) ||
        p.metadata.annotations?.['cdi.kubevirt.io/storage.pod.phase'] !== undefined && p.metadata.ownerReferences?.some((o) => o.name === props.ctx.name)
      )
    })
    .sort((a, b) => (b.metadata.creationTimestamp ?? '').localeCompare(a.metadata.creationTimestamp ?? '')),
)

const selected = ref('')
watch(
  workers,
  (list) => {
    if (!list.some((p) => p.metadata.name === selected.value)) selected.value = list[0]?.metadata.name ?? ''
  },
  { immediate: true },
)

const text = ref('')
const error = ref<string | null>(null)
const follow = ref(true)
const scroller = ref<HTMLElement | null>(null)

async function load() {
  const pod = selected.value
  const box = scroller.value
  // Someone who scrolled up to read is left where they are.
  const atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 24
  try {
    const log = await k8s.logs(props.ctx.namespace!, pod, { tailLines: 1000 })
    if (pod !== selected.value) return
    text.value = log
    error.value = null
    await nextTick()
    if (atEnd && scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
  } catch (e) {
    if (pod === selected.value) error.value = errorMessage(e)
  }
}
watch(selected, (pod) => {
  text.value = ''
  error.value = null
  if (pod) load()
}, { immediate: true })

const phase = computed(() => props.ctx.related.dataVolume?.status?.phase as string | undefined)
const active = computed(() => !!phase.value && !['Succeeded', 'Failed', 'Paused', 'WaitForFirstConsumer', 'PendingPopulation'].includes(phase.value))
const timer = setInterval(() => {
  if (follow.value && active.value && selected.value) load()
}, 4000)
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="flex h-full min-h-[420px] flex-col gap-2 p-3">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="panel-title">Import log</h2>
      <span v-if="phase" class="chip">{{ phase }}{{ ctx.related.dataVolume?.status?.progress && ctx.related.dataVolume.status.progress !== 'N/A' ? ` · ${ctx.related.dataVolume.status.progress}` : '' }}</span>
      <select v-if="workers.length > 1" v-model="selected" class="input w-72 max-w-full sm:ml-auto" aria-label="Worker pod">
        <option v-for="p in workers" :key="p.metadata.uid" :value="p.metadata.name">{{ p.metadata.name }} ({{ p.status?.phase }})</option>
      </select>
      <span v-else-if="selected" class="mono break-all text-fg-muted sm:ml-auto">{{ selected }}</span>
      <button type="button" class="btn btn-sm" :class="selected ? '' : 'ml-auto'" :disabled="!active" @click="follow = !follow"><Fa :icon="follow ? faPause : faPlay" /> {{ follow ? 'Following' : 'Paused' }}</button>
      <button type="button" class="btn btn-sm" :disabled="!selected" @click="load"><Fa :icon="faRotate" /> Refresh</button>
    </div>
    <Notice v-if="!ctx.related.dataVolume" kind="info">This claim was not created by a DataVolume, so there is no import to follow.</Notice>
    <LoadError v-else-if="pods.error.value" what="the worker pods" :error="pods.error.value" @retry="pods.retry" />
    <Notice v-else-if="pods.synced.value && !workers.length" kind="empty">
      No importer pod is running{{ phase === 'Succeeded' ? ': the import finished and CDI removed it' : phase ? ` (phase ${phase})` : '' }}.
    </Notice>
    <Notice v-if="error" kind="warning">{{ error }}</Notice>
    <pre v-if="selected" ref="scroller" tabindex="0" role="region" :aria-label="`Log of ${selected}`" class="mono min-h-0 flex-1 overflow-auto rounded-md border border-line bg-surface-0 p-3 text-[12px] leading-relaxed whitespace-pre-wrap">{{ text || 'No output yet.' }}</pre>
  </div>
</template>
