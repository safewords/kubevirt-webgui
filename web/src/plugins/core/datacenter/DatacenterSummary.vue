<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { faHeartPulse, faDesktop, faServer, faMicrochip } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { gateway } from '@/api/gateway'
import { useInventory } from '@/plugins/core/inventory'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { useWatch } from '@/stores/watch'
import Gauge from '@/components/ui/Gauge.vue'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { age, bytes, cores, percent, quantity } from '@/util/format'
import { nodeReady, nodeRoles, vmState, condition } from '@/util/kubevirt'
import { routeTo } from '@/util/nav'
import type { KObject } from '@/api/types'
import { createdAt, share, useClusterWatch, useNodeUsage } from './helpers'
import LoadState from './LoadState.vue'

defineProps<{ ctx: ObjectContext }>()
const inv = useInventory()
const cluster = useCluster()
const router = useRouter()

// The inventory has the nodes too; this says why there are none.
const nodes = useClusterWatch(() => 'v1', '', 'nodes')
const { usage, error: usageError, retry: retryUsage } = useNodeUsage()

// KubeVirt is installed once, in whatever namespace its operator was given. Someone
// who may not look everywhere is shown the usual one.
const kubevirts = useWatch(() => {
  const everywhere = cluster.has('kubevirt.io/v1/kubevirts') ? can({ verb: 'list', group: 'kubevirt.io', resource: 'kubevirts' }) : undefined
  return everywhere === undefined ? null : { apiVersion: 'kubevirt.io/v1', resource: 'kubevirts', ...(everywhere ? {} : { namespace: 'kubevirt', name: 'kubevirt' }) }
})
const kubevirt = computed(() => kubevirts.items.value[0] ?? null)

const states = computed(() => {
  const counts = { running: 0, stopped: 0, other: 0, error: 0 }
  for (const vm of inv.vms) {
    const s = vmState(vm, inv.vmiFor(vm))
    if (s === 'running' || s === 'paused' || s === 'migrating') counts.running++
    else if (s === 'stopped') counts.stopped++
    else if (s === 'error') counts.error++
    else counts.other++
  }
  return counts
})

const nodeStats = computed(() => {
  const ready = inv.nodes.filter(nodeReady).length
  const known = inv.nodes.some((n) => usage.value[n.metadata.name])
  let cpuCap = 0, memCap = 0, cpuUsed = 0, memUsed = 0
  for (const node of inv.nodes) {
    cpuCap += quantity(node.status?.allocatable?.cpu)
    memCap += quantity(node.status?.allocatable?.memory)
    const u = usage.value[node.metadata.name]
    if (u) {
      cpuUsed += u.cpu
      memUsed += u.memory
    }
  }
  const virt = inv.nodes.filter((n) => n.metadata.labels?.['kubevirt.io/schedulable'] === 'true').length
  return { ready, total: inv.nodes.length, known, cpuCap, memCap, cpuUsed, memUsed, virt }
})

const health = computed((): { ok: boolean | null; text: string } => {
  if (!cluster.has('kubevirt.io')) return { ok: null, text: 'KubeVirt is not installed' }
  if (!kubevirt.value) return { ok: null, text: kubevirts.synced.value ? 'KubeVirt status not readable' : 'Loading…' }
  const available = condition(kubevirt.value, 'Available')
  const degraded = condition(kubevirt.value, 'Degraded')
  if (degraded?.status === 'True') return { ok: false, text: degraded.message || 'KubeVirt is degraded' }
  if (available?.status === 'True') return { ok: true, text: 'KubeVirt: all components ready' }
  return { ok: false, text: available?.message || 'KubeVirt is not available' }
})

const used = (n: KObject, what: 'cpu' | 'memory') => share(usage.value[n.metadata.name]?.[what], quantity(n.status?.allocatable?.[what]))
const columns: Column<KObject>[] = [
  { key: 'name', label: 'Node', value: (n) => n.metadata.name },
  { key: 'status', label: 'Status', value: (n) => (nodeReady(n) ? (n.spec?.unschedulable ? 'maintenance' : 'online') : 'offline') },
  { key: 'roles', label: 'Roles', value: (n) => nodeRoles(n).join(', ') || 'worker' },
  { key: 'virt', label: 'Virtualization', value: (n) => (n.metadata.labels?.['kubevirt.io/schedulable'] === 'true' ? 'yes' : 'no') },
  { key: 'guests', label: 'Guests', align: 'right', value: (n) => inv.vmis.filter((v) => v.status?.nodeName === n.metadata.name).length },
  { key: 'cpu', label: 'CPU usage', align: 'right', value: (n) => used(n, 'cpu') },
  { key: 'memory', label: 'Memory usage', align: 'right', value: (n) => used(n, 'memory') },
  { key: 'version', label: 'Kubelet', value: (n) => n.status?.nodeInfo?.kubeletVersion },
  { key: 'age', label: 'Age', value: createdAt },
]
</script>

<template>
  <div class="grid gap-3 p-3 lg:grid-cols-2">
    <section class="card">
      <h2 class="card-header"><Fa :icon="faHeartPulse" class="text-fg-muted" /> Health</h2>
      <div class="grid grid-cols-1 gap-3 p-4 text-center sm:grid-cols-3">
        <div>
          <div class="text-fg-muted">Status</div>
          <div class="mt-1 text-2xl" :class="health.ok === null ? 'text-fg-subtle' : health.ok ? 'text-ok' : 'text-warn'">
            <Fa :icon="faHeartPulse" />
          </div>
          <div class="mt-1 text-xs break-words text-fg-muted">{{ health.text }}</div>
        </div>
        <div>
          <div class="text-fg-muted">Nodes</div>
          <div class="mt-1 text-2xl"><Fa :icon="faServer" class="text-fg-muted" /></div>
          <template v-if="!nodes.loading.value && !nodes.missing.value">
            <div class="mt-1"><span class="text-ok">{{ nodeStats.ready }} online</span> · <span :class="nodeStats.total - nodeStats.ready ? 'text-bad' : 'text-fg-subtle'">{{ nodeStats.total - nodeStats.ready }} offline</span></div>
            <div class="text-xs text-fg-muted">{{ nodeStats.virt }} can run VMs</div>
          </template>
          <div v-else class="mt-1 text-fg-subtle">{{ nodes.loading.value ? 'Loading…' : nodes.denied.value ? 'not visible to you' : 'not loaded' }}</div>
        </div>
        <div>
          <div class="text-fg-muted">Guests</div>
          <div class="mt-1 text-2xl"><Fa :icon="faDesktop" class="text-fg-muted" /></div>
          <div class="mt-1"><span class="text-ok">{{ states.running }} running</span> · {{ states.stopped }} stopped</div>
          <div class="text-xs" :class="states.error ? 'text-bad' : 'text-fg-muted'">{{ states.error }} in error · {{ states.other }} in transition</div>
        </div>
      </div>
    </section>

    <section class="card">
      <h2 class="card-header"><Fa :icon="faMicrochip" class="text-fg-muted" /> Resources</h2>
      <div class="space-y-4 p-4">
        <LoadError v-if="usageError" what="the usage of the nodes" :error="usageError" @retry="retryUsage" />
        <Gauge label="CPU" :value="nodeStats.known ? share(nodeStats.cpuUsed, nodeStats.cpuCap) : null" :detail="nodeStats.known ? `${cores(nodeStats.cpuUsed)} of ${cores(nodeStats.cpuCap)} cores` : `of ${cores(nodeStats.cpuCap)} cores`" />
        <Gauge label="Memory" :value="nodeStats.known ? share(nodeStats.memUsed, nodeStats.memCap) : null" :detail="nodeStats.known ? `${bytes(nodeStats.memUsed)} of ${bytes(nodeStats.memCap)}` : `of ${bytes(nodeStats.memCap)}`" />
        <dl class="kv">
          <dt>Kubernetes</dt>
          <dd>{{ cluster.kubernetesVersion ?? '—' }}</dd>
          <dt>KubeVirt</dt>
          <dd>{{ cluster.kubevirtVersion ?? 'not installed' }}</dd>
          <dt>CDI (disk import)</dt>
          <dd>{{ cluster.has('cdi.kubevirt.io') ? 'installed' : 'not installed' }}</dd>
          <dt>API server</dt>
          <dd class="mono break-all">{{ gateway.hello.value?.server.cluster }}</dd>
        </dl>
      </div>
    </section>

    <section class="min-w-0 lg:col-span-2">
      <h2 class="panel-title mb-2">Nodes</h2>
      <LoadState what="the nodes" :from="nodes" />
      <DataTable
        v-if="!nodes.missing.value"
        label="Nodes"
        :columns="columns"
        :rows="inv.nodes"
        :row-key="(n) => n.metadata.uid"
        :loading="nodes.loading.value"
        empty-text="No nodes"
        @activate="(n) => router.push(routeTo({ kind: 'node', name: n.metadata.name }))"
      >
        <template #cell-status="{ value }">
          <span :class="value === 'online' ? 'text-ok' : value === 'maintenance' ? 'text-warn' : 'text-bad'">{{ value }}</span>
        </template>
        <template #cell-cpu="{ value }">{{ percent(value as number | null) }}</template>
        <template #cell-memory="{ value }">{{ percent(value as number | null) }}</template>
        <template #cell-age="{ value }">{{ age(value as number) }}</template>
      </DataTable>
    </section>
  </div>
</template>
