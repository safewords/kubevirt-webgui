import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { node, samples, usualObjects } from '@/test/fixtures/objects'
import { silent } from '@/test/fixtures/nodes'
import { calls, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NodeSummary from './NodeSummary.vue'

const meta = {
  title: 'Node/NodeSummary',
  component: NodeSummary as never,
  render: panel(NodeSummary, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'padded' },
} satisfies Meta
export default meta
type Story = StoryObj

const dd = (canvas: any, term: string) => canvas.getByText(term, { selector: 'dt' }).nextElementSibling
const measured = { 'metrics.node': ({ emit }: any) => emit({ type: 'history', samples: samples(9.6, 78 * 1024 ** 3) }) }
const others = (name: string) => usualObjects().filter((o) => o.kind !== 'Node' || o.metadata.name !== name)

export const Online: Story = {
  parameters: {
    app: {
      gateway: {
        'metrics.node': ({ emit }: any) => {
          const known = samples(9.6, 78 * 1024 ** 3)
          emit({ type: 'history', samples: known })
          // The last one again, and then a newer one.
          emit({ type: 'sample', sample: known.at(-1) })
          emit({ type: 'sample', sample: { ts: Date.now() + 1000, cpu: 16, memory: 64.5 * 1024 ** 3 } })
        },
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('16.0 of 32.0 cores')).toBeVisible()
    await expect(canvas.getByText('50.0%', { selector: '.font-semibold' })).toBeVisible()
    await expect(dd(canvas, 'Status')).toHaveTextContent(/^online$/)
    await expect(dd(canvas, 'Roles')).toHaveTextContent('control-plane')
    await waitFor(() => expect(dd(canvas, 'Guests')).toHaveTextContent('1 running'))
    await expect(dd(canvas, 'Host CPU model')).toHaveTextContent('EPYC-Rome')
  },
}

/** Cordoned from elsewhere while the page is open. */
export const Cordoned: Story = {
  parameters: { app: { gateway: measured } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Status')).toHaveTextContent(/^online$/))
    theCluster().change({ apiVersion: 'v1', resource: 'nodes', name: 'heron' }, { spec: { unschedulable: true } })
    await waitFor(() => expect(dd(canvas, 'Status')).toHaveTextContent('online (cordoned for maintenance)'))
  },
}

export const NotReady: Story = {
  parameters: { app: { objects: () => [...others('heron'), node('heron', silent)], gateway: { 'metrics.node': ({ emit }: any) => emit({ type: 'error', error: { code: 'NotFound', status: 404, message: 'nodemetrics.metrics.k8s.io "heron" not found' } }) } } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Status')).toHaveTextContent(/^offline$/))
    await expect(dd(canvas, 'Status')).toHaveClass('text-bad')
    await expect(dd(canvas, 'Roles')).toHaveTextContent('worker')
  },
}

/** Both are worth knowing: it is down, and nothing new goes there when it comes back. */
export const NotReadyAndCordoned: Story = {
  parameters: { app: { objects: () => [...others('heron'), node('heron', { ...silent, spec: { unschedulable: true } })] } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Status')).toHaveTextContent('offline (cordoned)'))
  },
}

/** A cluster without metrics-server, or a node it has not reached. */
export const NothingMeasured: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('metrics-server has no measurements of this node.')).toBeVisible()
    await expect(canvas.getByText('of 32.0 cores')).toBeVisible()
  },
}

/** Trouble that passes: the message goes when a measurement comes. */
export const UsageFailsForAMoment: Story = {
  parameters: {
    app: {
      gateway: {
        'metrics.node': ({ emit }: any) => {
          emit({ type: 'error', error: { code: 'ServiceUnavailable', status: 503, message: 'the server is currently unable to handle the request' } })
          setTimeout(() => emit({ type: 'sample', sample: { ts: Date.now(), cpu: 8, memory: 1024 ** 3 } }), 300)
        },
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText(/could not be read, and is tried again: the server is currently unable/)).toBeVisible()
    await expect(await canvas.findByText('8.00 of 32.0 cores')).toBeVisible()
    await expect(canvas.queryByText(/is tried again/)).toBeNull()
  },
}

/** Refused for good: said once, and tried again on request. */
export const UsageRefused: Story = {
  parameters: { app: { gateway: { 'metrics.node': ({ end }: any) => end({ code: 'Forbidden', status: 403, message: 'nodes.metrics.k8s.io "heron" is forbidden' }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the usage of this node')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('metrics.node')).toHaveLength(2))
  },
}

/** Joined a second ago: nothing about it is known yet. */
export const JustJoined: Story = {
  parameters: { app: { objects: () => [...others('heron'), { ...node('heron'), metadata: { name: 'heron', uid: 'new', creationTimestamp: new Date().toISOString() }, spec: {}, status: {} }] } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Status')).toHaveTextContent('offline'))
    for (const term of ['OS', 'Kernel', 'Kubelet', 'Capacity', 'Host CPU model', 'KVM devices']) await expect(dd(canvas, term)).toHaveTextContent(/^—$/)
    await expect(dd(canvas, 'Runs VMs')).toHaveTextContent('no')
  },
}

/** A guest names the node, and this person may not read it. */
export const NodeNotVisible: Story = {
  parameters: { app: { denied: ['list nodes', 'get nodes'], gateway: measured } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Joined')).toHaveTextContent(/^—$/))
    await expect(dd(canvas, 'Kubelet')).toHaveTextContent(/^—$/)
  },
}

export const Phone: Story = {
  parameters: { app: { gateway: measured } },
  globals: { viewport: { value: 'phone320' } },
}
