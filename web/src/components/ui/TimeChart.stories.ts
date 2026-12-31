import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { HOUR, MINUTE, samples } from '@/test/fixtures/objects'
import { bytes, cores, time } from '@/util/format'
import TimeChart, { type Series } from './TimeChart.vue'

const cpu = (points: Series['points']): Series => ({ label: 'CPU', color: 'var(--chart-1)', points })
const memory = (points: Series['points']): Series => ({ label: 'Memory', color: 'var(--chart-2)', points })
/** `values`, a minute apart, the last one a moment ago. */
const lately = (...values: number[]) => values.map((value, i) => ({ ts: Date.now() - (values.length - 1 - i) * MINUTE, value }))

const meta = {
  title: 'UI/TimeChart',
  component: TimeChart,
  args: { title: 'CPU usage', series: [cpu(samples().map(({ ts, cpu }) => ({ ts, value: cpu })))], format: (v: number) => cores(v), max: 2 },
} satisfies Meta<typeof TimeChart>
export default meta
type Story = StoryObj<typeof meta>

const graph = (canvas: ReturnType<typeof within>) => canvas.getByRole('img')
/** It has taken the size there is. */
const fitted = (svg: Element) => waitFor(() => expect(Math.abs((svg as SVGSVGElement).viewBox.baseVal.width - svg.getBoundingClientRect().width)).toBeLessThan(2))
/** The pointer at this share of the graph's width. */
const point = (svg: Element, share: number) => {
  const { left, width, top } = svg.getBoundingClientRect()
  svg.dispatchEvent(new MouseEvent('mousemove', { clientX: left + width * share, clientY: top + 20, bubbles: true }))
}

/** The last hour of a machine that has two CPUs. */
export const AnHour: Story = {
  async play({ canvas }) {
    await expect(graph(canvas)).toHaveAccessibleName(/^CPU usage, the last 1h: CPU is \d+m now, between 420m and 780m\.$/)
  },
}

/** Pointing at it reads off the nearest measurement of each series. */
export const PointedAt: Story = {
  args: { title: 'Client throughput', max: null, series: [cpu(lately(1, 2, 3, 4)), memory(lately(10, 20)), { label: 'Swap', color: 'var(--info)', points: [] }] },
  async play({ canvas }) {
    const svg = graph(canvas)
    await fitted(svg)
    point(svg, 0.99)
    await waitFor(() => expect(canvas.getByText('4.00')).toBeVisible())
    await expect(canvas.getByText('20.0')).toBeVisible()
    await expect(canvas.getByText('—')).toBeVisible()
    point(svg, 0.01)
    await waitFor(() => expect(canvas.queryByText('4.00')).toBeNull())
    point(svg, 0.3)
    await waitFor(() => expect(canvas.getByText('1.00')).toBeVisible())
    svg.dispatchEvent(new MouseEvent('mouseleave'))
    await waitFor(() => expect(canvas.queryByText('1.00')).toBeNull())
  },
}

/** The same figures without a graph, the latest first. */
export const AsATable: Story = {
  args: { title: 'Usage', max: null, series: [cpu(lately(1, 2)), memory([{ ts: Date.now() - 10 * MINUTE, value: 3 }])] },
  async play({ canvas, args }) {
    await userEvent.click(canvas.getByRole('button', { name: 'Table: Usage' }))
    const table = canvas.getByRole('table')
    const rows = within(table).getAllByRole('row').map((row) => within(row).queryAllByRole('cell').map((cell) => cell.textContent))
    await expect(rows.slice(1).map(([, ...values]) => values)).toEqual([['2.00', '—'], ['1.00', '—'], ['—', '3.00']])
    await expect(rows[1][0]).toContain(time(args.series[0].points[1].ts))
    await expect(canvas.queryByRole('img')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Graph: Usage' }))
    await expect(graph(canvas)).toBeVisible()
  },
}

export const NothingYet: Story = {
  args: { series: [cpu([])] },
  async play({ canvas }) {
    await expect(canvas.getByText('No data yet')).toBeVisible()
    await expect(graph(canvas)).toHaveAccessibleName('CPU usage, the last 1h: no data yet.')
    point(graph(canvas), 0.5)
    await userEvent.click(canvas.getByRole('button', { name: 'Table: CPU usage' }))
    await expect(within(canvas.getByRole('table')).getByText('No data yet')).toBeVisible()
  },
}

/** Measurements from before the window, and ones that are not numbers, are not drawn. */
export const OnlyOldData: Story = {
  args: { series: [cpu([{ ts: Date.now() - 3 * HOUR, value: 1 }, { ts: Date.now(), value: NaN }]), memory([])] },
  async play({ canvas, canvasElement }) {
    await expect(canvas.getByText('No data yet')).toBeVisible()
    await expect(canvasElement.querySelector('path')).toBeNull()
  },
}

/** One of two series has something to show. */
export const OneSeriesMissing: Story = {
  args: { series: [cpu(lately(1)), memory([])] },
  play: ({ canvas }) => expect(graph(canvas)).toHaveAccessibleName(/CPU is 1\.00 now, between 1\.00 and 1\.00; Memory has no data yet\.$/),
}

export const AllZero: Story = { args: { max: null, series: [cpu(lately(0, 0, 0))] } }

/** The server's clock is ahead of the browser's: its latest measurement is the right edge. */
export const ClockAhead: Story = {
  args: { series: [cpu([{ ts: Date.now() + 20 * MINUTE, value: 1 }])] },
  async play({ canvasElement }) {
    const { cx } = canvasElement.querySelector('circle')!
    const { width } = canvasElement.querySelector('svg')!.viewBox.baseVal
    await expect(cx.baseVal.value).toBeCloseTo(width - 8, 0)
  },
}

/** Letters keep their shape on a phone: it is drawn at the size it has. */
export const Phone: Story = {
  args: { title: 'Memory usage of the whole datacenter', format: (v: number) => bytes(v, 0), max: 128 * 1024 ** 3, series: [memory(samples(0.6, 90 * 1024 ** 3).map(({ ts, memory }) => ({ ts, value: memory }))), cpu(lately(40 * 1024 ** 3))] },
  globals: { viewport: { value: 'phone320' } },
  async play({ canvasElement }) {
    await fitted(canvasElement.querySelector('svg')!)
  },
}
