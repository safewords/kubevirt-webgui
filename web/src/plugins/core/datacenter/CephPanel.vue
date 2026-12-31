<script setup lang="ts">
/**
 * Ceph: one panel, four views — the overview (is data safe, what to do,
 * trends), OSDs by machine with management, pools and capacity, and what
 * Kubernetes knows (classes, CSI driver, disks).
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { faRotate, faGaugeHigh, faServer, faDatabase, faCubes } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import CephOverview from './ceph/CephOverview.vue'
import CephOsds from './ceph/CephOsds.vue'
import CephPools from './ceph/CephPools.vue'
import CephKubernetes from './ceph/CephKubernetes.vue'
import { ceph, refreshCeph, useCephPolling } from './ceph/useCeph'

defineProps<{ ctx: ObjectContext }>()
const stop = useCephPolling()
onBeforeUnmount(stop)

const TABS = [
  { id: 'overview', label: 'Overview', icon: faGaugeHigh },
  { id: 'osds', label: 'OSDs', icon: faServer },
  { id: 'pools', label: 'Pools', icon: faDatabase },
  { id: 'kubernetes', label: 'Kubernetes', icon: faCubes },
]
const KEY = 'ceph-panel-tab'
function lastTab() {
  try {
    const last = localStorage.getItem(KEY)
    if (TABS.some((t) => t.id === last)) return last!
  } catch {
    /* a per-viewer convenience only */
  }
  return 'overview'
}
const tab = ref(lastTab())
function go(id: string) {
  tab.value = id
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* a per-viewer convenience only */
  }
}

const down = computed(() => (ceph.status?.osds ?? []).filter((o) => !o.up).length)
</script>

<template>
  <div class="p-3">
    <div class="mb-3 flex flex-wrap items-center gap-1 border-b border-line">
      <button
        v-for="t in TABS"
        :key="t.id"
        type="button"
        class="-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2"
        :class="tab === t.id ? 'border-accent font-medium text-fg' : 'border-transparent text-fg-muted hover:text-fg'"
        :aria-pressed="tab === t.id"
        @click="go(t.id)"
      >
        <Fa :icon="t.icon" /> {{ t.label }}
        <span v-if="t.id === 'osds' && down" class="chip bg-bad/15 text-xs text-bad">{{ down }} down</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm ml-auto" :aria-busy="ceph.loading" @click="refreshCeph"><Fa :icon="faRotate" :spin="ceph.loading" /> Refresh</button>
    </div>

    <template v-if="tab !== 'kubernetes'">
      <LoadError v-if="ceph.statusError" class="mb-3" what="the state of Ceph" :error="ceph.statusError" @retry="refreshCeph" />
      <Notice v-if="!ceph.status && !ceph.statusError" kind="loading">Loading…</Notice>
      <Notice v-if="ceph.status && !ceph.status.configured" kind="info" title="Cluster health is not connected">
        Kubernetes reaches Ceph only through its CSI driver, which reports nothing about the cluster's health. Enable the manager's prometheus module
        (<code class="mono">ceph mgr module enable prometheus</code>) and set <code class="mono">CEPH_METRICS_URLS</code> to each manager
        (<code class="mono break-all">http://&lt;manager&gt;:9283/metrics</code>). For OSD details and management, also set the <code class="mono">CEPH_DASHBOARD_*</code> variables. The documentation has the steps.
      </Notice>
      <template v-else-if="ceph.status">
        <CephOverview v-if="tab === 'overview'" @go="go" />
        <CephOsds v-else-if="tab === 'osds'" />
        <CephPools v-else />
      </template>
    </template>
    <CephKubernetes v-else />
  </div>
</template>
