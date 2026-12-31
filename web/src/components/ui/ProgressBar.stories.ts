import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import ProgressBar from './ProgressBar.vue'

const meta = { title: 'UI/ProgressBar', component: ProgressBar, args: { value: 0.4, label: 'Memory copied' } } satisfies Meta<typeof ProgressBar>
export default meta
type Story = StoryObj<typeof meta>

export const PartWay: Story = {
  async play({ canvas, canvasElement }) {
    await expect(canvas.getByRole('progressbar', { name: 'Memory copied' })).toHaveAttribute('aria-valuenow', '40')
    await expect(canvasElement.querySelector<HTMLElement>('[style]')!.style.width).toBe('40%')
  },
}
export const Small: Story = { args: { size: 'sm', label: undefined }, play: ({ canvas }) => expect(canvas.getByRole('progressbar', { name: 'Progress' })).toBeVisible() }
/** How much there is to do is not known. */
export const Unknown: Story = {
  args: { value: null },
  play: ({ canvas }) => expect(canvas.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow'),
}
/** More was copied than was announced. */
export const PastTheEnd: Story = { args: { value: 1.3 }, play: ({ canvas }) => expect(canvas.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100') }
