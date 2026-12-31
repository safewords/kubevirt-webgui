import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import Gauge from './Gauge.vue'

const meta = { title: 'UI/Gauge', component: Gauge, args: { label: 'Memory', value: 0.42, detail: '53.8 GiB of 128.0 GiB' } } satisfies Meta<typeof Gauge>
export default meta
type Story = StoryObj<typeof meta>

const width = (canvasElement: HTMLElement) => canvasElement.querySelector<HTMLElement>('[style]')!.style.width

export const Usual: Story = {
  async play({ canvas, canvasElement }) {
    await expect(canvas.getByText('42.0%')).toBeVisible()
    await expect(width(canvasElement)).toBe('42%')
  },
}
export const FillingUp: Story = { args: { value: 0.8 } }
export const NearlyFull: Story = { args: { value: 0.96 } }

/** A machine may use more than its share for a while. The figure says so; the bar is full. */
export const MoreThanAll: Story = {
  args: { label: 'CPU', value: 1.24, detail: '2.48 of 2 vCPU' },
  async play({ canvas, canvasElement }) {
    await expect(canvas.getByText('124.0%')).toBeVisible()
    await expect(width(canvasElement)).toBe('100%')
  },
}
export const Unknown: Story = {
  args: { value: null, detail: undefined },
  play: ({ canvas }) => expect(canvas.getByText('—')).toBeVisible(),
}
/** Nothing of nothing. */
export const NotANumber: Story = {
  args: { value: 0 / 0, detail: '0 B of 0 B' },
  async play({ canvas, canvasElement }) {
    await expect(canvas.getByText('—')).toBeVisible()
    await expect(width(canvasElement)).toBe('0%')
  },
}
export const LongText: Story = {
  args: { label: '/var/lib/containers/storage/overlay/a-very-long-mount-point-name', detail: '1023.9 GiB of 1024.0 GiB' },
  globals: { viewport: { value: 'phone320' } },
}
