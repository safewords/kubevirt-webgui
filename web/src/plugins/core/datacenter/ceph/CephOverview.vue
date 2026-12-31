<script setup lang="ts">
/** Ceph at a glance: is data safe, what is wrong and what to do, and how it has been trending. */
import { computed } from 'vue'
import { faCircleCheck, faTriangleExclamation, faCircleXmark, faCircleQuestion, faShieldHalved, faHardDrive, faServer, faGaugeHigh } from '@fortawesome/free-solid-svg-icons'
import TimeChart from '@/components/ui/TimeChart.vue'
import LoadError from '@/components/ui/LoadError.vue'
import { bytes } from '@/util/format'
import StackedBar, { type Part } from './StackedBar.vue'
import { barWidth, ceph, checkHelp, count, fillOf, fillText, headline, historyWindowMs, isSlow, ops, points, rate, refreshCeph, shareInPlace, URGENCY_LABEL, type Urgency } from './useCeph'

const emit = defineEmits<{ go: [tab: string] }>()

const s = computed(() => ceph.status)
const h = computed(() => s.value?.history)
const windowMs = computed(() => historyWindowMs(h.value))

const icon = computed(() => ({ ok: faCircleCheck, warn: faTriangleExclamation, bad: faCircleXmark, unknown: faCircleQuestion })[headline.value.level])
const tone = computed(() => ({ ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', unknown: 'text-fg-subtle' })[headline.value.level])
const border = computed(() => ({ ok: 'border-ok', warn: 'border-warn', bad: 'border-bad', unknown: 'border-line' })[headline.value.level])

// Tiles
const used = computed(() => fillOf(s.value?.capacity?.usedBytes, s.value?.capacity?.totalBytes))
const usedText = computed(() => ((used.value ?? 0) > 0.85 ? 'text-bad' : (used.value ?? 0) > 0.7 ? 'text-warn' : ''))
const copies = computed(() => s.value?.objects?.copies ?? 0)
const missing = computed(() => s.value?.objects?.degraded ?? 0)
const osdCounts = computed(() => {
  const osds = s.value?.osds ?? []
  return { total: osds.length, up: osds.filter((o) => o.up).length, in: osds.filter((o) => o.in).length, slow: osds.filter(isSlow).length }
})
const quorum = computed(() => ({ in: (s.value?.mons ?? []).filter((m) => m.inQuorum).length, total: s.value?.mons?.length ?? 0 }))
const io = computed(() => {
  const hh = h.value
  const i = (hh?.ts.length ?? 0) - 1
  if (!hh || i < 0) return null
  return { read: hh.readBytes[i], write: hh.writeBytes[i], rops: hh.readOps[i], wops: hh.writeOps[i], recovery: hh.recoveryBytes[i] }
})

// Checks, grouped by how much they matter.
const grouped = computed(() => {
  const groups: Record<Urgency, Array<{ name: string; severity: string }>> = { now: [], soon: [], housekeeping: [] }
  for (const c of s.value?.health?.checks ?? []) groups[checkHelp(c.name).urgency].push(c)
  return (Object.keys(groups) as Urgency[]).filter((u) => groups[u].length).map((u) => ({ urgency: u, checks: groups[u] }))
})

/** An error raised only by checks that do not touch data. */
const onlyHousekeeping = computed(() => {
  const errors = (s.value?.health?.checks ?? []).filter((c) => c.severity === 'HEALTH_ERR')
  return errors.length > 0 && errors.every((c) => checkHelp(c.name).urgency === 'housekeeping')
})

// Placement groups: exact states from the dashboard when we have them.
const PG_COLOR = (state: string) =>
  /down|incomplete|inconsistent|stale|unfound|damaged|failed/.test(state)
    ? 'var(--bad)'
    : /degraded/.test(state)
      ? 'var(--warn)'
      : /undersized/.test(state)
        ? 'color-mix(in srgb, var(--warn) 50%, var(--surface-1))'
        : /recover|backfill|peering|activating|remapped|scrub/.test(state)
        ? 'var(--info)'
        : state === 'active+clean'
          ? 'var(--ok)'
          : 'var(--fg-subtle)'
const PG_NOTE: Record<string, string> = {
  'active+clean': 'fully replicated',
  'active+undersized': 'fewer copies than asked, data intact',
  'active+undersized+degraded': 'objects missing a copy',
}
const pgParts = computed<Part[]>(() => {
  const exact = ceph.osds?.pgStatuses
  if (exact && Object.keys(exact).length) {
    return Object.entries(exact)
      .sort((a, b) => (a[0] === 'active+clean' ? -1 : b[0] === 'active+clean' ? 1 : b[1] - a[1]))
      .map(([k, v]) => ({ key: k, label: k, value: v, color: PG_COLOR(k), note: PG_NOTE[k] }))
  }
  const st = s.value?.pgs?.states ?? {}
  const total = s.value?.pgs?.total ?? 0
  const clean = st.clean ?? 0
  return [
    { key: 'clean', label: 'clean', value: clean, color: 'var(--ok)' },
    { key: 'other', label: 'not clean', value: Math.max(0, total - clean), color: 'var(--warn)' },
  ]
})

// Charts
const throughput = computed(() => [
  { label: 'Read', color: 'var(--chart-2)', points: points(h.value, 'readBytes') },
  { label: 'Write', color: 'var(--chart-1)', points: points(h.value, 'writeBytes') },
])
const iops = computed(() => [
  { label: 'Read', color: 'var(--chart-2)', points: points(h.value, 'readOps') },
  { label: 'Write', color: 'var(--chart-1)', points: points(h.value, 'writeOps') },
])
const capacity = computed(() => [{ label: 'Used (raw)', color: 'var(--chart-2)', points: points(h.value, 'usedBytes') }])
const degraded = computed(() => [{ label: 'Missing copies', color: 'var(--warn)', points: points(h.value, 'degradedObjects') }])
const showDegradedChart = computed(() => (h.value?.degradedObjects ?? []).some((v) => v > 0))
</script>

<template>
  <div class="space-y-4">
    <LoadError v-if="s?.error" what="figures from Ceph" :error="s.error" @retry="refreshCeph" />

    <!-- The headline: is the data safe? -->
    <section class="card border-l-4 p-4" :class="border">
      <div class="flex items-start gap-3">
        <Fa :icon="icon" class="mt-0.5 text-2xl" :class="tone" />
        <div class="min-w-0 flex-1">
          <h2 class="text-lg font-semibold">{{ headline.title }}</h2>
          <p class="break-words text-fg-muted">{{ headline.detail }}</p>
          <p v-if="s?.health" class="mt-1 text-xs break-words text-fg-muted">
            Ceph reports <span class="mono">{{ s.health.status }}</span><template v-if="onlyHousekeeping">, raised only by the housekeeping below and not by data loss</template><template v-if="s.flags?.length"> · flags set: <span class="mono">{{ s.flags.join(', ') }}</span></template>
          </p>
        </div>
      </div>
    </section>

    <template v-if="s?.health">
      <!-- Tiles -->
      <section class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div class="card p-3">
          <h3 class="flex items-center gap-1.5 text-xs font-normal text-fg-muted"><Fa :icon="faShieldHalved" /> Data redundancy</h3>
          <div class="mt-1 text-2xl font-semibold" :class="!copies ? '' : missing ? 'text-warn' : 'text-ok'">{{ copies ? shareInPlace(missing, copies) : '—' }}</div>
          <div class="text-xs text-fg-muted">{{ copies ? `of object copies in place · ${count(missing)} missing of ${count(copies)}` : 'nothing is stored yet' }}</div>
        </div>
        <div class="card p-3">
          <h3 class="flex items-center gap-1.5 text-xs font-normal text-fg-muted"><Fa :icon="faHardDrive" /> Capacity used</h3>
          <div class="mt-1 text-2xl font-semibold" :class="usedText">{{ fillText(used) }}</div>
          <div class="mt-1 h-1.5 w-full overflow-hidden rounded bg-surface-2"><div class="h-full rounded" :class="usedText ? (usedText === 'text-bad' ? 'bg-bad' : 'bg-warn') : 'bg-accent'" :style="{ width: barWidth(used) }" /></div>
          <div class="mt-1 text-xs text-fg-muted">{{ bytes(s.capacity?.usedBytes) }} raw of {{ bytes(s.capacity?.totalBytes) }}</div>
        </div>
        <div class="card p-3">
          <h3 class="flex items-center gap-1.5 text-xs font-normal text-fg-muted"><Fa :icon="faServer" /> OSDs up · in</h3>
          <div class="mt-1 text-2xl font-semibold" :class="!osdCounts.total ? '' : osdCounts.up === osdCounts.total ? 'text-ok' : 'text-warn'">{{ osdCounts.up }} · {{ osdCounts.in }} <span class="text-sm font-normal text-fg-muted">of {{ osdCounts.total }}</span></div>
          <div class="text-xs text-fg-muted">
            {{ quorum.in }} of {{ quorum.total }} monitors in quorum<template v-if="osdCounts.slow"> · <span class="text-warn">{{ osdCounts.slow }} slow</span></template>
          </div>
          <button type="button" class="mt-1 h-6 text-xs text-accent underline underline-offset-2" @click="emit('go', 'osds')">Show the OSDs</button>
        </div>
        <div class="card p-3">
          <h3 class="flex items-center gap-1.5 text-xs font-normal text-fg-muted"><Fa :icon="faGaugeHigh" /> Client I/O now</h3>
          <div class="mt-1 text-2xl font-semibold">{{ io ? rate(io.read + io.write) : '—' }}</div>
          <div class="text-xs text-fg-muted">
            <template v-if="io">read {{ rate(io.read) }} · write {{ rate(io.write) }} · {{ ops(io.rops + io.wops) }} op/s<template v-if="io.recovery"> · recovering {{ rate(io.recovery) }}</template></template>
            <template v-else>Collecting. Figures appear after a minute.</template>
          </div>
        </div>
      </section>

      <!-- What is wrong, and what to do -->
      <section v-if="grouped.length" class="card">
        <h2 class="card-header">What Ceph is reporting</h2>
        <div class="divide-y divide-line">
          <div v-for="g in grouped" :key="g.urgency" class="p-3">
            <h3 class="mb-2 text-xs font-semibold tracking-wide uppercase" :class="g.urgency === 'now' ? 'text-warn' : 'text-fg-muted'">{{ URGENCY_LABEL[g.urgency] }}</h3>
            <ul class="space-y-2.5">
              <li v-for="c in g.checks" :key="c.name" class="flex gap-2.5">
                <Fa :icon="c.severity === 'HEALTH_ERR' ? faCircleXmark : faTriangleExclamation" class="mt-1 shrink-0" :class="c.severity === 'HEALTH_ERR' ? 'text-bad' : 'text-warn'" />
                <div class="min-w-0">
                  <div class="font-medium">{{ checkHelp(c.name).title }} <span class="mono ml-1 text-xs font-normal break-all text-fg-muted">{{ c.name }}</span></div>
                  <div class="text-fg-muted">{{ checkHelp(c.name).meaning }}</div>
                  <div><span class="text-fg-muted">What to do:</span> {{ checkHelp(c.name).fix }}</div>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <!-- Placement groups -->
      <section class="card p-3">
        <div class="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-medium">Placement groups</h2>
          <span class="text-xs text-fg-muted">{{ count(s.pgs?.total) }} in all<template v-if="ceph.osds?.scrubStatus"> · scrubbing {{ ceph.osds.scrubStatus.toLowerCase() }}</template></span>
        </div>
        <StackedBar :parts="pgParts" />
        <p class="mt-2 text-xs text-fg-muted">Ceph splits every pool into placement groups and keeps each on several OSDs. Green is fully replicated; amber is readable but short of copies; red is unavailable.</p>
      </section>

      <!-- Trends -->
      <section class="grid gap-3 xl:grid-cols-2">
        <TimeChart title="Client throughput" :series="throughput" :format="rate" :window-ms="windowMs" />
        <TimeChart title="Client operations" :series="iops" :format="(v) => `${ops(v)} op/s`" :window-ms="windowMs" />
        <TimeChart title="Raw capacity used" :series="capacity" :format="bytes" :max="s.capacity?.totalBytes ?? null" :window-ms="windowMs" />
        <TimeChart v-if="showDegradedChart" title="Missing object copies" :series="degraded" :format="count" :window-ms="windowMs" />
      </section>
      <p class="text-xs text-fg-muted">
        The server samples the trends every {{ h?.intervalSeconds ?? 30 }} s and keeps them in memory for 24 hours, so they start empty after it restarts.
        <template v-if="s.source">From <span class="mono break-all">{{ s.source }}</span>.</template>
      </p>
    </template>
  </div>
</template>
