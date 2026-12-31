import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { address, broken, busy, noMetrics, refused, screenOf, without } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { condition, kubevirt, merge, node, stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { calls, never } from '@/test/gateway'
import DatacenterSummary from './DatacenterSummary.vue'

const meta = {
  title: 'Datacenter/DatacenterSummary',
  component: DatacenterSummary,
  render: screenOf(DatacenterSummary),
  parameters: { layout: 'fullscreen', app: { gateway: { 'metrics.nodes': busy } } },
} satisfies Meta
export default meta
type Story = StoryObj

const withNodes = (...nodes: ReturnType<typeof node>[]) => () => [...without('Node'), ...nodes]

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('3 online')).toBeVisible()
    await expect(canvas.getByText('KubeVirt: all components ready')).toBeVisible()
    await expect(canvas.getByText('1 in error · 0 in transition')).toBeVisible()
    await waitFor(() => expect(canvas.getByText('34.0 of 96.0 cores', { exact: false })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: 'kestrel' }))
    await waitFor(() => expect(address()).toBe('/c/node/kestrel'))
  },
}

/** Nodes added a moment ago report no resources yet: there is nothing to take a share of. */
export const NothingAllocatable: Story = {
  parameters: { app: { objects: withNodes(node('heron', { status: { allocatable: { cpu: '0', memory: '0' } } }), node('siskin', { status: { allocatable: null, conditions: [] } })) } },
  async play({ canvas, canvasElement }) {
    await expect(await canvas.findByRole('button', { name: 'siskin' })).toBeVisible()
    await expect(canvas.getByText('1 offline')).toBeVisible()
    await expect(canvasElement).not.toHaveTextContent(/NaN|Infinity/)
  },
}

/** Unknown is not 0%. */
export const WithoutMetrics: Story = {
  parameters: { app: { gateway: { 'metrics.nodes': noMetrics } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the usage of the nodes')).toBeVisible()
    await expect(await canvas.findByText('of 96.0 cores')).toBeVisible()
    await expect(canvas.queryByText('0.0%')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(calls('metrics.nodes')).toHaveLength(2)
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch nodes': never, 'watch kubevirts': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).not.toHaveLength(0)
    await expect(canvas.queryByText('No nodes')).toBeNull()
  },
}

export const NoNodes: Story = {
  parameters: { app: { objects: withNodes() } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No nodes')).toBeVisible()
    await expect(canvas.getByText('0 online')).toBeVisible()
  },
}

export const Failed: Story = {
  parameters: { app: { gateway: { 'watch nodes': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the nodes')).toBeVisible()
    await expect(canvas.getByText('not loaded')).toBeVisible()
    await expect(canvas.queryByText('No nodes')).toBeNull()
  },
}

/** Someone with a namespace of their own sees their guests, and is told what is kept from them. */
export const MayNotSeeNodes: Story = {
  parameters: { app: { denied: ['* nodes', '* kubevirts'], gateway: { 'metrics.nodes': refused(403, 'Forbidden', 'nodes.metrics.k8s.io is forbidden') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the nodes')).toBeVisible()
    await expect(canvas.getByText('not visible to you')).toBeVisible()
    await expect(await canvas.findByText('KubeVirt status not readable')).toBeVisible()
  },
}

/** KubeVirt lives in whatever namespace its operator was given. */
export const KubeVirtElsewhere: Story = {
  parameters: { app: { objects: () => [...without('KubeVirt'), kubevirt({ metadata: { namespace: 'virt-platform' } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeVirt: all components ready')).toBeVisible()
  },
}

const kubevirtSays = (...conditions: object[]) => () => usualObjects().map((o) => (o.kind === 'KubeVirt' ? merge(o, { status: { conditions } }) : o))

export const Degraded: Story = {
  parameters: { app: { objects: kubevirtSays(condition('Degraded', 'True', 'UpdateFailed', 'virt-handler is not ready on kestrel, and has not been for the last forty minutes.')) } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/virt-handler is not ready/)).toBeVisible()
  },
}
export const DegradedWithoutReason: Story = {
  parameters: { app: { objects: kubevirtSays(condition('Degraded')) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeVirt is degraded')).toBeVisible()
  },
}
export const NotAvailable: Story = {
  parameters: { app: { objects: kubevirtSays() } },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeVirt is not available')).toBeVisible()
  },
}

/** Plain Kubernetes: no virtualization, no disk import. */
export const NotInstalled: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('kubevirt.io', 'cdi.kubevirt.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeVirt is not installed')).toBeVisible()
    await expect(canvas.getAllByText('not installed')).toHaveLength(2)
  },
}

/** A machine that is starting, a node that runs none, and a server that does not say its version. */
export const InTransition: Story = {
  parameters: {
    app: {
      objects: () => [...usualObjects(), stoppedVm('starting', { status: { printableStatus: 'Starting' } }), node('dunlin', { metadata: { labels: { 'kubevirt.io/schedulable': 'false' } } })],
      gateway: { 'cluster.discovery': () => ({ ...discoveryWithout(), serverVersion: null }) },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('1 in error · 1 in transition')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Virtualization' }))
    await waitFor(() => expect(within(canvas.getByRole('button', { name: 'dunlin' }).closest('tr')!).getByText('no')).toBeVisible())
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
