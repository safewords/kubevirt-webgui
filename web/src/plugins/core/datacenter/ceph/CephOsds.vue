<script setup lang="ts">
/**
 * OSDs by machine: every disk Ceph stores data on, where it is, how full,
 * how busy, how fast, and the cluster flags that change how Ceph reacts
 * while machines are down.
 */
import { computed } from 'vue'
import { faServer, faCircleCheck, faCircleXmark, faCircleMinus, faFlag, faPowerOff } from '@fortawesome/free-solid-svg-icons'
import { gateway } from '@/api/gateway'
import { confirm, openDialog, run } from '@/services/dialogs'
import { useInventory } from '@/plugins/core/inventory'
import { nodeReady } from '@/util/kubevirt'
import { bytes } from '@/util/format'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { plural } from '../helpers'
import Sparkline from './Sparkline.vue'
import CephOsdDialog from './CephOsdDialog.vue'
import { barWidth, ceph, fillOf, fillText, FLAGS, isSlow, latencyPoints, ms, ops, rate, refreshSoon, SLOW_MS, type CephOsd } from './useCeph'

const inv = useInventory()
const o = computed(() => ceph.osds)
const manage = computed(() => !!o.value?.manage)

/** Latency comes from the prometheus figures; usage and I/O from the dashboard. */
const latency = computed(() => new Map((ceph.status?.osds ?? []).map((x) => [Number(x.id), x])))

// OSDs from the dashboard when it answers, else the prometheus view (no usage, no actions).
const osds = computed<CephOsd[]>(() => {
  if (o.value?.osds?.length) return o.value.osds
  return (ceph.status?.osds ?? []).map((x) => ({
    id: Number(x.id), host: x.host ?? null, up: x.up, in: x.in, state: [], deviceClass: x.deviceClass ?? null, crushWeight: null, reweight: null, primaryAffinity: 1,
    usedBytes: 0, totalBytes: 0, pgs: 0, readOps: 0, writeOps: 0, readBytes: 0, writeBytes: 0, flags: [],
  }))
})

const hosts = computed(() => {
  const services = new Map((o.value?.hosts ?? []).map((h) => [h.name, h.services ?? []]))
  // An OSD outside the CRUSH map is on no machine Ceph knows of.
  const names = [...new Set([...osds.value.map((x) => x.host ?? ''), ...services.keys()])].sort()
  return names.map((name) => {
    const list = osds.value.filter((x) => (x.host ?? '') === name).sort((a, b) => a.id - b.id)
    const node = inv.nodes.find((n) => n.metadata.name === name)
    const total = list.reduce((n, x) => n + (x.totalBytes || 0), 0)
    const used = list.reduce((n, x) => n + (x.usedBytes || 0), 0)
    const daemons = (services.get(name) ?? []).filter((s) => !s.startsWith('osd.')).map((s) => s.split('.')[0])
    return {
      name,
      resting: list.length > 0 && list.every((x) => x.flags?.includes('noout')),
      flagsKnown: list.every((x) => x.flags),
      osds: list,
      total,
      used,
      daemons: [...new Set(daemons)].sort(),
      node: node ? (nodeReady(node) ? 'Ready' : 'NotReady') : null,
      down: list.length > 0 && list.every((x) => !x.up),
    }
  })
})

/** Mean fill across OSDs with a size, to show imbalance. */
const meanFill = computed(() => {
  const sized = osds.value.filter((x) => x.totalBytes)
  const t = sized.reduce((n, x) => n + x.totalBytes, 0)
  return fillOf(sized.reduce((n, x) => n + x.usedBytes, 0), t)
})
const fill = (x: CephOsd) => fillOf(x.usedBytes, x.totalBytes)
const shade = (f: number) => (f > 0.85 ? 'bg-bad' : f > 0.7 ? 'bg-warn' : 'bg-accent')
const latencyOf = (id: number) => latency.value.get(id)?.commitLatencyMs ?? null

/** The dashboard's answer, else that of the prometheus figures. `undefined`: neither says. */
const flags = computed(() => o.value?.flags ?? ceph.status?.flags)
const flagsSet = computed(() => new Set(flags.value))
const whyFixed = computed(() => (!manage.value ? 'Needs permission to update nodes' : flags.value ? undefined : 'Ceph did not say which flags are set'))

async function toggleFlag(name: string, label: string, meaning: string) {
  const enable = !flagsSet.value.has(name)
  const ok = await confirm({
    title: `${enable ? 'Set' : 'Clear'} ${name} for the whole cluster`,
    message: enable ? `${label}. ${meaning}` : `Ceph acts normally again. Until now: ${meaning}`,
    confirmText: `${enable ? 'Set' : 'Clear'} ${name}`,
    danger: enable && ['norecover', 'nodown', 'noup', 'noin'].includes(name),
  })
  if (!ok) return
  await run(`${enable ? 'Set' : 'Clear'} ${name}`, () => gateway.call('ceph.flag', { flag: name, enabled: enable }))
  refreshSoon()
}

async function maintenance(host: string, list: CephOsd[]) {
  const ids = list.map((x) => x.id)
  const enable = !list.every((x) => x.flags?.includes('noout'))
  const ok = await confirm({
    title: enable ? `Prepare ${host} for maintenance` : `End maintenance on ${host}`,
    message: enable
      ? `Sets noout on ${ids.map((i) => `osd.${i}`).join(', ')}: while ${host} is down for a reboot or repair, Ceph will not mark its OSDs out or start copying their data elsewhere. Data stays available from the other copies. Remember to end maintenance afterwards.`
      : `Clears noout on ${ids.map((i) => `osd.${i}`).join(', ')}, so Ceph reacts normally if ${host}'s OSDs go down again.`,
    confirmText: enable ? 'Set noout' : 'Clear noout',
  })
  if (!ok) return
  await run(enable ? `Maintenance on ${host}` : `End maintenance on ${host}`, () => gateway.call('ceph.flag', { flag: 'noout', enabled: enable, osds: ids }))
  refreshSoon()
}

function open(x: CephOsd) {
  openDialog(CephOsdDialog, { id: x.id })
}
</script>

<template>
  <div class="space-y-4">
    <Notice v-if="!o?.available" kind="info" title="Read-only view">
      OSD usage, devices and management come from the Ceph dashboard API, which gave no answer:
      <span class="mono break-words">{{ o?.reason }}</span>. Health and latency still show from the prometheus figures.
    </Notice>
    <Notice v-else-if="!manage" kind="info">You can see the OSDs but not change them: managing Ceph needs permission to update nodes in Kubernetes.</Notice>
    <Notice v-if="!hosts.length" kind="empty">{{ o?.osds || ceph.status?.osds ? 'Ceph reports no OSDs.' : 'The OSDs are not known: Ceph gave no answer.' }}</Notice>

    <!-- Machines -->
    <section class="grid gap-3 2xl:grid-cols-2">
      <div v-for="h in hosts" :key="h.name" class="card min-w-0" :class="h.down ? 'border-bad' : ''">
        <div class="card-header flex h-auto! min-h-9 flex-wrap items-center gap-2 py-1">
          <Fa :icon="faServer" class="text-fg-muted" />
          <h2 class="font-medium break-words">{{ h.name || 'On no known machine' }}</h2>
          <span v-if="h.node" class="chip text-xs" :class="h.node === 'Ready' ? 'text-ok' : 'text-bad'">node {{ h.node === 'Ready' ? 'ready' : 'not ready' }}</span>
          <span v-for="d in h.daemons" :key="d" class="chip mono text-xs" :title="`runs a Ceph ${d}`">{{ d }}</span>
          <span class="ml-auto text-xs text-fg-muted">{{ h.total ? `${bytes(h.used)} of ${bytes(h.total)} · ${plural(h.osds.length, 'OSD')}` : '' }}</span>
          <button v-if="manage && h.name && h.osds.length" type="button" class="btn btn-ghost btn-sm" :aria-label="h.resting ? `End maintenance on ${h.name}` : `Prepare ${h.name} for maintenance`" :disabled="!h.flagsKnown" :title="h.flagsKnown ? undefined : 'Ceph did not say which flags are set'" @click="maintenance(h.name, h.osds)">
            <Fa :icon="faPowerOff" /> {{ h.resting ? 'End maintenance' : 'Maintenance' }}
          </button>
        </div>
        <p v-if="h.down" class="px-3 py-2 text-bad">Every OSD on this machine is down. Usually the machine is off. Its data is served from copies elsewhere.</p>
        <p v-if="!h.osds.length" class="p-3 text-fg-muted">No OSDs. This machine runs {{ h.daemons.join(', ') || 'nothing Ceph knows of' }}.</p>
        <ScrollArea v-else :label="`OSDs on ${h.name || 'no known machine'}`" class="rounded-none! border-0!">
          <table class="w-full">
            <thead class="text-left text-xs text-fg-muted">
              <tr>
                <th scope="col" class="px-3 py-1.5 font-normal">OSD</th>
                <th scope="col" class="py-1.5 font-normal">State</th>
                <th scope="col" class="py-1.5 font-normal">Fill</th>
                <th scope="col" class="py-1.5 text-right font-normal">PGs</th>
                <th scope="col" class="py-1.5 pl-3 font-normal">Latency</th>
                <th scope="col" class="py-1.5 pr-3 text-right font-normal">I/O</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="x in h.osds" :key="x.id" class="cursor-pointer border-t border-line hover:bg-surface-2" @click="open(x)">
                <td class="px-3 py-1.5 whitespace-nowrap">
                  <button type="button" class="mono h-6 font-medium underline decoration-line-strong underline-offset-2 hover:text-accent" @click.stop="open(x)">osd.{{ x.id }}</button>
                  <span class="chip ml-1.5 text-xs"><span class="inline-block size-2 rounded-sm" :style="{ background: x.deviceClass === 'hdd' ? 'var(--chart-1)' : 'var(--chart-2)' }" /> {{ x.deviceClass || 'no class' }}</span>
                  <span v-for="f in x.flags" :key="f" class="chip ml-1 text-xs text-warn"><Fa :icon="faFlag" /> {{ f }}</span>
                </td>
                <td class="py-1.5 pr-3 whitespace-nowrap">
                  <Fa :icon="x.up && x.in ? faCircleCheck : x.up ? faCircleMinus : faCircleXmark" :class="x.up && x.in ? 'text-ok' : x.up ? 'text-warn' : 'text-bad'" />
                  {{ x.up ? 'up' : 'down' }} · {{ x.in ? 'in' : 'out' }}
                </td>
                <td class="py-1.5 pr-3">
                  <div v-if="fill(x) !== null" class="flex items-center gap-2 whitespace-nowrap">
                    <div class="relative h-1.5 w-28 shrink-0 rounded bg-surface-2">
                      <div class="h-full rounded" :class="shade(fill(x)!)" :style="{ width: barWidth(fill(x)) }" />
                      <div class="absolute -top-0.5 h-2.5 w-px bg-fg-muted" :style="{ left: barWidth(meanFill) }" />
                    </div>
                    <span class="text-xs text-fg-muted">{{ fillText(fill(x)) }} of {{ bytes(x.totalBytes) }}</span>
                  </div>
                  <span v-else class="text-fg-muted">—</span>
                </td>
                <td class="py-1.5 text-right">{{ x.pgs || '—' }}</td>
                <td class="py-1.5 pl-3 whitespace-nowrap">
                  <template v-if="x.up">
                    <Sparkline :points="latencyPoints(ceph.status?.history, x.id)" :format="ms" :warn-above="SLOW_MS" :width="70" :height="20" :label="`Latency of osd.${x.id}`" />
                    <span class="ml-1.5" :class="isSlow({ up: true, commitLatencyMs: latencyOf(x.id) }) ? 'font-medium text-warn' : ''">{{ latencyOf(x.id) === null ? '—' : ms(latencyOf(x.id)!) }}</span>
                  </template>
                  <span v-else class="text-fg-muted">—</span>
                </td>
                <td class="py-1.5 pr-3 text-right text-xs whitespace-nowrap text-fg-muted">
                  <template v-if="x.up && (x.readOps || x.writeOps)">{{ ops(x.readOps + x.writeOps) }} op/s<br />{{ rate(x.readBytes + x.writeBytes) }}</template>
                  <template v-else>—</template>
                </td>
              </tr>
            </tbody>
          </table>
        </ScrollArea>
      </div>
    </section>
    <p class="text-xs text-fg-muted">
      Open an OSD for its disk, SMART health and actions. The tick on each fill bar is the cluster average; an OSD far above it holds more than its share.
      Latency is how long the disk takes to commit a write; from {{ SLOW_MS }} ms guests will notice.
    </p>

    <!-- Cluster flags -->
    <section class="card">
      <h2 class="card-header flex items-center gap-2"><Fa :icon="faFlag" class="text-fg-muted" /> Cluster flags</h2>
      <p class="px-3 pt-2 text-fg-muted">These change how Ceph reacts to OSDs going down. Most are for planned maintenance: set them before, clear them after. For one machine, prefer its Maintenance button above.</p>
      <p v-if="o?.available && !flags" class="px-3 pt-2 text-warn" role="status">Which flags are set is not known: Ceph did not say. Those below may be set all the same.</p>
      <ul class="grid gap-x-6 gap-y-2 p-3 md:grid-cols-2">
        <li v-for="f in FLAGS" :key="f.name" class="flex items-start gap-2.5">
          <button
            type="button"
            class="inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed"
            :class="flagsSet.has(f.name) ? 'border-warn bg-warn' : 'border-line-strong bg-surface-2'"
            :disabled="!!whyFixed"
            role="switch"
            :aria-checked="flagsSet.has(f.name)"
            :aria-label="`${f.label} (${f.name})`"
            :title="whyFixed"
            @click="toggleFlag(f.name, f.label, f.meaning)"
          >
            <span class="size-4 rounded-full border border-line-strong bg-surface-1 shadow transition-transform" :class="flagsSet.has(f.name) ? 'translate-x-5.5' : 'translate-x-0.5'" />
          </button>
          <div class="min-w-0">
            <div class="font-medium">{{ f.label }} <span class="mono text-xs font-normal text-fg-muted">{{ f.name }}</span></div>
            <div class="text-xs text-fg-muted">{{ f.meaning }}</div>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>
