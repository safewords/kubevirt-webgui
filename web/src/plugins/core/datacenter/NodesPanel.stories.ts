import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { address, broken, busy, noMetrics, screenOf, without } from '@/test/fixtures/datacenter'
import { condition, node } from '@/test/fixtures/objects'
import { calls, never } from '@/test/gateway'
import NodesPanel from './NodesPanel.vue'

const meta = {
  title: 'Datacenter/NodesPanel',
  component: NodesPanel,
  render: screenOf(NodesPanel),
  parameters: { layout: 'fullscreen', app: { gateway: { 'metrics.nodes': busy } } },
} satisfies Meta
export default meta
type Story = StoryObj

const withNodes = (...nodes: ReturnType<typeof node>[]) => () => [...without('Node'), ...nodes]

export const Default: Story = {
  async play({ canvas }) {
    const row = within((await canvas.findByRole('button', { name: 'kestrel' })).closest('tr')!)
    await waitFor(() => expect(row.getByText('80.0%')).toBeVisible())
    await expect(row.getByText('95.2%')).toBeVisible()
    await expect(within(canvas.getByRole('button', { name: 'plover' }).closest('tr')!).getByText('maintenance')).toBeVisible()
    await userEvent.type(canvas.getByRole('searchbox'), 'kest')
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'heron' })).toBeNull())
    await userEvent.click(canvas.getByRole('button', { name: 'kestrel' }))
    await waitFor(() => expect(address()).toBe('/c/node/kestrel'))
  },
}

/** A node with nothing allocatable has no percentage, and one that is gone is not ready. */
export const NothingAllocatable: Story = {
  parameters: {
    app: {
      objects: withNodes(
        node('heron', { metadata: { labels: { 'kubevirt.io/schedulable': 'false' } }, status: { allocatable: { cpu: '0', memory: '0' } } }),
        node('siskin', { status: { allocatable: null, capacity: null, addresses: null, nodeInfo: null, conditions: [condition('Ready', 'Unknown', 'NodeStatusUnknown')] } }),
      ),
    },
  },
  async play({ canvas, canvasElement }) {
    await expect(await canvas.findByRole('button', { name: 'siskin' })).toBeVisible()
    await expect(canvas.queryByText(/%$/)).toBeNull()
    await expect(canvasElement).not.toHaveTextContent(/NaN|Infinity/)
  },
}

export const WithoutMetrics: Story = {
  parameters: { app: { gateway: { 'metrics.nodes': noMetrics } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the usage of the nodes')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(calls('metrics.nodes')).toHaveLength(2)
  },
}

export const NoNodes: Story = {
  parameters: { app: { objects: withNodes() } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No nodes')).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch nodes': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
    await expect(canvas.queryByText('No nodes')).toBeNull()
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch nodes': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the nodes')).toBeVisible()
    const before = calls('watch').filter((w) => w.resource === 'nodes').length
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').filter((w) => w.resource === 'nodes').length).toBeGreaterThan(before))
  },
}
export const MayNotSeeNodes: Story = {
  parameters: { app: { denied: ['* nodes'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the nodes')).toBeVisible()
    await expect(canvas.queryByText('No nodes')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
