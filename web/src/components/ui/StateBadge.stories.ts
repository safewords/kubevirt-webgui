import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect } from 'storybook/test'
import { stateStyle } from '@/util/kubevirt'
import StateBadge from './StateBadge.vue'

const meta = { title: 'UI/StateBadge', component: StateBadge, args: { state: 'running' } } satisfies Meta<typeof StateBadge>
export default meta
type Story = StoryObj<typeof meta>

export const Running: Story = { play: ({ canvas }) => expect(canvas.getByText('running')).toBeVisible() }
/** A word with every colour. */
export const Every: Story = {
  render: () => () => h('ul', { class: 'space-y-1' }, Object.keys(stateStyle).map((state) => h('li', h(StateBadge, { state })))),
  async play({ canvas }) {
    for (const { label } of Object.values(stateStyle)) await expect(canvas.getByText(label)).toBeVisible()
  },
}
/** In KubeVirt's own words, where they say more. */
export const OwnWords: Story = { args: { state: 'error', label: 'ErrorUnschedulable' }, play: ({ canvas }) => expect(canvas.getByText('ErrorUnschedulable')).toBeVisible() }
/** A state this app has not heard of is shown as it came. */
export const NotHeardOf: Story = { args: { state: 'WaitingForReceiver' }, play: ({ canvas }) => expect(canvas.getByText('WaitingForReceiver')).toBeVisible() }
export const Nothing: Story = { args: { state: '', label: '' }, play: ({ canvas }) => expect(canvas.getByText('unknown')).toBeVisible() }
