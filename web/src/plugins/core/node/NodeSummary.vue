<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { faServer, faMicrochip } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { MetricSample } from '@/api/types'
import { gateway, type RpcError, type Subscription } from '@/api/gateway'
import Gauge from '@/components/ui/Gauge.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import TimeChart from '@/components/ui/TimeChart.vue'
import { bytes, cores, quantity, age } from '@/util/format'
import { nodeReady, nodeRoles } from '@/util/kubevirt'
import { guestsLoaded, guestsOn } from './guests'

const props = defineProps<{ ctx: ObjectContext }>()
const node = computed(() => props.ctx.object)

const samples = ref<MetricSample[]>([])
/** Why there is no usage to show: refused for good, or not there for now. */
const refused = ref<RpcError | null>(null)
const missing = ref<string | null>(null)
let sub: Subscription
function measure() {
  refused.value = null
  sub = gateway.subscribe(
    'metrics.node',
    { name: props.ctx.name },
    (event) => {
      missing.value = event.type === 'idle' ? 'metrics-server has no measurements of this node.' : event.type === 'error' ? `The usage could not be read, and is tried again: ${event.error.message}` : null
      if (event.type === 'history') samples.value = event.samples
      else if (event.type === 'sample') {
        const last = samples.value[samples.value.length - 1]
        if (!last || last.ts !== event.sample.ts) samples.value = [...samples.value.slice(-719), event.sample]
      }
    },
    (error) => (refused.value = error ?? null),
  )
}
measure()
onBeforeUnmount(() => sub.close())

const latest = computed(() => samples.value[samples.value.length - 1] ?? null)
const cpuCap = computed(() => quantity(node.value?.status?.allocatable?.cpu))
const memCap = computed(() => quantity(node.value?.status?.allocatable?.memory))
const capacity = computed(() => node.value?.status?.capacity)
const info = computed(() => node.value?.status?.nodeInfo ?? {})
const guests = computed(() => guestsOn(props.ctx.name))
const status = computed(() => {
  const cordoned = !!node.value?.spec?.unschedulable
  if (!nodeReady(node.value)) return { text: cordoned ? 'offline (cordoned)' : 'offline', tone: 'text-bad' }
  return cordoned ? { text: 'online (cordoned for maintenance)', tone: 'text-warn' } : { text: 'online', tone: 'text-ok' }
})
const cpuModel = computed(() => Object.keys(node.value?.metadata.labels ?? {}).find((k) => k.startsWith('host-model-cpu.node.kubevirt.io/'))?.split('/')[1])
</script>

<template>
  <div class="grid gap-3 p-3 xl:grid-cols-2">
    <div class="card">
      <div class="card-header"><Fa :icon="faServer" class="text-fg-muted" /> {{ ctx.name }}</div>
      <dl class="kv p-3">
        <dt>Status</dt>
        <dd :class="status.tone">{{ status.text }}</dd>
        <dt>Roles</dt>
        <dd>{{ nodeRoles(node).join(', ') || 'worker' }}</dd>
        <dt>Guests</dt>
        <dd>{{ guestsLoaded() ? `${guests.length} running` : '—' }}</dd>
        <dt>Runs VMs</dt>
        <dd>{{ node?.metadata.labels?.['kubevirt.io/schedulable'] === 'true' ? 'yes' : 'no' }}</dd>
        <dt>Host CPU model</dt>
        <dd>{{ cpuModel ?? '—' }}</dd>
        <dt>Addresses</dt>
        <dd><span v-for="a in node?.status?.addresses ?? []" :key="a.type + a.address" class="mono mr-2">{{ a.address }}</span></dd>
        <dt>OS</dt>
        <dd>{{ info.osImage ?? '—' }}</dd>
        <dt>Kernel</dt>
        <dd class="mono">{{ info.kernelVersion ?? '—' }}</dd>
        <dt>Kubelet</dt>
        <dd>{{ [info.kubeletVersion, info.containerRuntimeVersion].filter(Boolean).join(' · ') || '—' }}</dd>
        <dt>Joined</dt>
        <dd>{{ node ? `${age(node.metadata.creationTimestamp)} ago` : '—' }}</dd>
      </dl>
    </div>
    <div class="card">
      <div class="card-header"><Fa :icon="faMicrochip" class="text-fg-muted" /> Usage</div>
      <div class="space-y-4 p-3">
        <LoadError v-if="refused" what="the usage of this node" :error="refused" @retry="measure" />
        <Notice v-else-if="missing" kind="info">{{ missing }}</Notice>
        <Gauge label="CPU" :value="latest && cpuCap ? latest.cpu / cpuCap : null" :detail="`${latest ? cores(latest.cpu) : '—'} of ${cores(cpuCap)} cores`" />
        <Gauge label="Memory" :value="latest && memCap ? latest.memory / memCap : null" :detail="`${latest ? bytes(latest.memory) : '—'} of ${bytes(memCap)}`" />
        <dl class="kv">
          <dt>Capacity</dt>
          <dd>{{ capacity ? `${capacity.cpu} CPU · ${bytes(quantity(capacity.memory))} · ${capacity.pods} pods` : '—' }}</dd>
          <dt>KVM devices</dt>
          <dd>{{ node?.status?.allocatable?.['devices.kubevirt.io/kvm'] ?? '—' }}</dd>
        </dl>
      </div>
    </div>
    <TimeChart title="CPU usage" :series="[{ label: 'CPU', color: 'var(--chart-1)', points: samples.map((s) => ({ ts: s.ts, value: s.cpu })) }]" :format="(v) => cores(v)" :max="cpuCap" />
    <TimeChart title="Memory usage" :series="[{ label: 'Memory', color: 'var(--chart-2)', points: samples.map((s) => ({ ts: s.ts, value: s.memory })) }]" :format="(v) => bytes(v, 0)" :max="memCap" />
  </div>
</template>
