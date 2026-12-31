import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import StackedBar from './StackedBar.vue'

const meta = {
  title: 'Datacenter/Ceph/StackedBar',
  component: StackedBar,
  render: (args) => ({ components: { StackedBar }, setup: () => ({ args }), template: '<main><h1 class="sr-only">A bar</h1><StackedBar v-bind="args" /></main>' }),
  args: {
    parts: [
      { key: 'clean', label: 'active+clean', value: 1200, color: 'var(--ok)', note: 'fully replicated' },
      { key: 'degraded', label: 'active+undersized+degraded', value: 41, color: 'var(--warn)' },
      { key: 'down', label: 'down', value: 0, color: 'var(--bad)' },
    ],
  },
} satisfies Meta<typeof StackedBar>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  async play({ canvas }) {
    const bar = canvas.getByRole('img', { name: `active+clean ${(1200).toLocaleString()}, active+undersized+degraded 41` })
    await userEvent.hover(bar.children[0])
    await expect(await canvas.findByText(/\(96.7%\)/)).toBeVisible()
    await expect(canvas.getByText(/fully replicated/)).toBeVisible()
    await userEvent.unhover(bar.children[0])
    await waitFor(() => expect(canvas.queryByText(/fully replicated/)).toBeNull())
    const legend = canvas.getByText('active+undersized+degraded')
    await userEvent.hover(legend)
    await expect(await canvas.findByText(/\(3.3%\)/)).toBeVisible()
    await userEvent.unhover(legend)
  },
}
/** All zero: no bar, rather than a picture of nothing without a name. */
export const Empty: Story = {
  args: { parts: [{ key: 'a', label: 'stored', value: 0, color: 'var(--ok)' }] },
  async play({ canvas }) {
    await expect(canvas.getByText('Nothing to show yet.')).toBeVisible()
    await expect(canvas.queryByRole('img')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
