import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fireEvent, waitFor } from 'storybook/test'
import Sparkline from './Sparkline.vue'

const at = (values: number[]) => values.map((value, i) => ({ ts: Date.UTC(2026, 0, 1, 12, i), value }))

const meta = {
  title: 'Datacenter/Ceph/Sparkline',
  component: Sparkline,
  render: (args) => ({ components: { Sparkline }, setup: () => ({ args }), template: '<main><h1 class="sr-only">A trend</h1><Sparkline v-bind="args" /></main>' }),
  args: { label: 'Latency of osd.3', points: at([2, 3, 2, 8, 4]), format: (v: number) => `${v} ms` },
} satisfies Meta<typeof Sparkline>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  async play({ canvas }) {
    const line = canvas.getByRole('img', { name: 'Latency of osd.3: latest 4 ms' })
    const box = line.getBoundingClientRect()
    await fireEvent.mouseMove(line, { clientX: box.left + box.width * 0.75, clientY: box.top + 5 })
    await expect(await canvas.findByText(/^8 ms ·/)).toBeVisible()
    await fireEvent.mouseLeave(line)
    await waitFor(() => expect(canvas.queryByText(/^8 ms ·/)).toBeNull())
  },
}
export const AboveTheLimit: Story = { args: { warnAbove: 6, points: at([2, 3, 9, 12, 11]) } }
export const BelowTheLimit: Story = { args: { warnAbove: 50 } }
/** Every point at the same moment, and all of them zero. */
export const Flat: Story = { args: { points: [{ ts: 5, value: 0 }, { ts: 5, value: 0 }] } }
export const NotEnoughYet: Story = {
  args: { points: at([2]) },
  async play({ canvas }) {
    await expect(canvas.getByText('collecting…')).toBeVisible()
  },
}
