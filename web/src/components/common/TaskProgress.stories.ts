import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect } from 'storybook/test'
import TaskProgress from './TaskProgress.vue'

const GIB = 1024 ** 3
const bytes = { done: 10 * GIB, total: 40 * GIB, unit: 'bytes' as const, rate: 0.5 * GIB, detail: 'Copying web-1-root' }

const meta = {
  title: 'Common/TaskProgress',
  component: TaskProgress,
  args: { progress: bytes },
  render: (args) => () => h('div', { class: 'max-w-xl' }, h(TaskProgress, args)),
} satisfies Meta<typeof TaskProgress>
export default meta
type Story = StoryObj<typeof meta>

export const Copying: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole('progressbar', { name: 'Copying web-1-root' })).toHaveAttribute('aria-valuenow', '25')
    await expect(canvas.getByText('10.0 GiB of 40.0 GiB · 512.0 MiB/s · 1m left')).toBeVisible()
  },
}
export const Counting: Story = {
  args: { progress: { done: 1200, total: 5000, unit: 'items', rate: 12.34, detail: 'Evicting pods from plover' } },
  play: ({ canvas }) => expect(canvas.getByText(`${(1200).toLocaleString()} of ${(5000).toLocaleString()} · 12.3/s · 5m 7s left`)).toBeVisible(),
}
/** How much there is in all is not known. */
export const NoTotal: Story = {
  args: { progress: { done: 3 * GIB, unit: 'bytes' } },
  async play({ canvas }) {
    await expect(canvas.getByText('3.0 GiB')).toBeVisible()
    await expect(canvas.getByRole('progressbar', { name: 'Progress' })).not.toHaveAttribute('aria-valuenow')
  },
}
/** More than was announced is still no more than all of it. */
export const PastTheEnd: Story = {
  args: { progress: { ...bytes, done: 41 * GIB } },
  async play({ canvas }) {
    await expect(canvas.getByText('100%')).toBeVisible()
    await expect(canvas.queryByText(/left/)).toBeNull()
  },
}

/** One line of the task list. */
export const Compact: Story = {
  args: { compact: true },
  async play({ canvas }) {
    await expect(canvas.getByText('25%')).toBeVisible()
    await expect(canvas.getByText('512.0 MiB/s')).toBeVisible()
    await expect(canvas.getByTitle('Copying web-1-root: 10.0 GiB of 40.0 GiB · 512.0 MiB/s · 1m left')).toBeVisible()
  },
}
export const CompactCounting: Story = {
  args: { compact: true, progress: { done: 3, unit: 'items', detail: 'Evicting pods from plover' } },
  play: ({ canvas }) => expect(canvas.getByText('Evicting pods from plover')).toBeVisible(),
}
export const Phone: Story = {
  args: { progress: { ...bytes, detail: `Copying ${'a-very-long-machine-name-'.repeat(3)}root` } },
  globals: { viewport: { value: 'phone320' } },
}
