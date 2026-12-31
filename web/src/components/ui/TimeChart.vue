<script setup lang="ts">
/**
 * A small time-series area chart — the RRD graphs on a Proxmox summary.
 * Plain SVG, so it costs nothing to load and follows the theme's tokens.
 * The same figures are there as a sentence and as a table.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { dateTime, duration, time } from '@/util/format'
import ScrollArea from './ScrollArea.vue'

export interface Series {
  label: string
  color: string
  points: Array<{ ts: number; value: number }>
}

const props = withDefaults(
  defineProps<{
    title: string
    series: Series[]
    format: (value: number) => string
    /** A fixed maximum (e.g. allocated memory); otherwise scaled to the data. */
    max?: number | null
    height?: number
    windowMs?: number
  }>(),
  { height: 150, windowMs: 60 * 60 * 1000, max: null },
)

// Drawn at the size it has, so that its letters are not stretched.
const width = ref(600)
const box = ref<HTMLElement | null>(null)
let sizes: ResizeObserver
onMounted(() => {
  sizes = new ResizeObserver(([{ contentRect }]) => {
    // Nothing while the table is shown in its place.
    if (contentRect.width) width.value = Math.round(contentRect.width)
  })
  sizes.observe(box.value!)
})
onBeforeUnmount(() => sizes.disconnect())

const pad = { top: 8, right: 8, bottom: 20, left: 62 }
const hover = ref<number | null>(null)
const asTable = ref(false)

const now = computed(() => props.series.reduce((latest, s) => s.points.reduce((t, p) => Math.max(t, p.ts), latest), Date.now()))
const from = computed(() => now.value - props.windowMs)
/** What is measured within the window, oldest first. */
const visible = computed(() => props.series.map((s) => ({ ...s, points: s.points.filter((p) => p.ts >= from.value && Number.isFinite(p.value)).sort((a, b) => a.ts - b.ts) })))
const hasData = computed(() => visible.value.some((s) => s.points.length))

const highest = (points: Series['points']) => points.reduce((max, p) => Math.max(max, p.value), -Infinity)
const lowest = (points: Series['points']) => points.reduce((min, p) => Math.min(min, p.value), Infinity)

const top = computed(() => {
  const max = visible.value.reduce((m, s) => Math.max(m, highest(s.points)), props.max ?? 0)
  return max > 0 ? max * 1.1 : 1
})

const plotW = computed(() => width.value - pad.left - pad.right)
const plotH = computed(() => props.height - pad.top - pad.bottom)
const x = (ts: number) => pad.left + ((ts - from.value) / props.windowMs) * plotW.value
const y = (v: number) => pad.top + plotH.value - (v / top.value) * plotH.value

const paths = computed(() =>
  visible.value
    .filter((s) => s.points.length)
    .map((s) => {
      const line = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
      const end = s.points[s.points.length - 1]
      const bottom = pad.top + plotH.value
      return { ...s, line, area: `${line} L${x(end.ts).toFixed(1)},${bottom} L${x(s.points[0].ts).toFixed(1)},${bottom} Z`, last: { x: x(end.ts), y: y(end.value) } }
    }),
)

const gridLines = computed(() => [0, 0.25, 0.5, 0.75, 1].map((f) => ({ y: pad.top + plotH.value - f * plotH.value, label: props.format(f * top.value) })))
const timeTicks = computed(() => [0, 1, 2, 3, 4].map((i) => from.value + (props.windowMs / 4) * i).map((ts) => ({ x: x(ts), label: time(ts).slice(0, 5) })))

const hoverInfo = computed(() => {
  if (hover.value === null || !hasData.value) return null
  const ts = from.value + ((hover.value - pad.left) / plotW.value) * props.windowMs
  const values = visible.value.map((s) => ({
    label: s.label,
    color: s.color,
    point: s.points.reduce<Series['points'][number] | null>((best, p) => (best && Math.abs(best.ts - ts) <= Math.abs(p.ts - ts) ? best : p), null),
  }))
  const anchor = values.find((v) => v.point)!.point!
  return { x: x(anchor.ts), ts: anchor.ts, values }
})

/** The graph in words. */
const summary = computed(() => {
  const range = `${props.title}, the last ${duration(props.windowMs)}`
  if (!hasData.value) return `${range}: no data yet.`
  const each = visible.value.map(({ label, points }) =>
    points.length ? `${label} is ${props.format(points[points.length - 1].value)} now, between ${props.format(lowest(points))} and ${props.format(highest(points))}` : `${label} has no data yet`,
  )
  return `${range}: ${each.join('; ')}.`
})

/** Every moment something was measured, the latest first. */
const rows = computed(() => {
  const at = new Map<number, Array<number | undefined>>()
  visible.value.forEach((s, index) => {
    for (const p of s.points) {
      const row = at.get(p.ts) ?? visible.value.map(() => undefined)
      row[index] = p.value
      at.set(p.ts, row)
    }
  })
  return [...at].sort(([a], [b]) => b - a).map(([ts, values]) => ({ ts, values }))
})

function onMove(event: MouseEvent) {
  const px = event.clientX - box.value!.getBoundingClientRect().left
  hover.value = px >= pad.left && px <= width.value - pad.right ? px : null
}
</script>

<template>
  <div class="card min-w-0">
    <div class="card-header h-auto min-h-9 flex-wrap justify-between py-1">
      <span>{{ title }}</span>
      <span class="flex flex-wrap items-center gap-x-3 text-xs font-normal text-fg-muted">
        <span v-for="s in series" :key="s.label" class="flex items-center gap-1.5">
          <span class="h-0.5 w-3 rounded" :style="{ background: s.color }" />{{ s.label }}
        </span>
        <button type="button" class="btn btn-ghost btn-sm" :aria-label="asTable ? `Graph: ${title}` : `Table: ${title}`" @click="asTable = !asTable">{{ asTable ? 'Graph' : 'Table' }}</button>
      </span>
    </div>
    <div class="p-2">
      <ScrollArea v-if="asTable" :label="`${title}, as a table`" :style="{ height: `${height}px` }">
        <table class="table-dense">
          <thead>
            <tr>
              <th>Time</th>
              <th v-for="s in series" :key="s.label" class="text-right">{{ s.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.ts">
              <td class="tabular-nums">{{ dateTime(row.ts) }}</td>
              <td v-for="(value, i) in row.values" :key="i" class="text-right tabular-nums">{{ value === undefined ? '—' : format(value) }}</td>
            </tr>
            <tr v-if="!rows.length">
              <td :colspan="series.length + 1" class="text-center text-fg-subtle">No data yet</td>
            </tr>
          </tbody>
        </table>
      </ScrollArea>
      <div v-show="!asTable" ref="box" class="relative">
        <svg role="img" :aria-label="summary" :viewBox="`0 0 ${width} ${height}`" class="block w-full" :style="{ height: `${height}px` }" @mousemove="onMove" @mouseleave="hover = null">
          <g>
            <line v-for="g in gridLines" :key="g.y" :x1="pad.left" :x2="width - pad.right" :y1="g.y" :y2="g.y" stroke="var(--chart-grid)" stroke-width="1" />
            <text v-for="g in gridLines" :key="`l${g.y}`" :x="pad.left - 6" :y="g.y + 3" text-anchor="end" class="fill-fg-subtle" font-size="11">{{ g.label }}</text>
            <text v-for="(t, i) in timeTicks" :key="t.x" :x="t.x" :y="height - 5" :text-anchor="i === 0 ? 'start' : i === timeTicks.length - 1 ? 'end' : 'middle'" class="fill-fg-subtle" font-size="11">{{ t.label }}</text>
          </g>
          <g v-for="p in paths" :key="p.label">
            <path :d="p.area" :fill="p.color" fill-opacity="0.16" />
            <path :d="p.line" :stroke="p.color" stroke-width="1.6" fill="none" />
            <circle :cx="p.last.x" :cy="p.last.y" r="2.5" :fill="p.color" />
          </g>
          <line v-if="hoverInfo" :x1="hoverInfo.x" :x2="hoverInfo.x" :y1="pad.top" :y2="pad.top + plotH" stroke="var(--line-strong)" stroke-dasharray="3 3" />
        </svg>
        <div v-if="hoverInfo" class="pointer-events-none absolute top-0 right-1 rounded border border-line bg-surface-1/95 px-2 py-1 text-xs shadow">
          <div class="text-fg-muted">{{ time(hoverInfo.ts) }}</div>
          <div v-for="v in hoverInfo.values" :key="v.label" class="flex items-center gap-1.5">
            <span class="size-2 rounded-full" :style="{ background: v.color }" />
            {{ v.label }}: <span class="font-semibold tabular-nums">{{ v.point ? format(v.point.value) : '—' }}</span>
          </div>
        </div>
        <div v-if="!hasData" class="absolute inset-0 flex items-center justify-center text-fg-subtle" aria-hidden="true">No data yet</div>
      </div>
    </div>
  </div>
</template>
