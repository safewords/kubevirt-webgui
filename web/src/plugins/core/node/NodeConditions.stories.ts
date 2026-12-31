import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, waitFor } from 'storybook/test'
import { node, usualObjects } from '@/test/fixtures/objects'
import { silent } from '@/test/fixtures/nodes'
import { panel } from '@/test/story'
import NodeConditions from './NodeConditions.vue'

const with_ = (extra: object, bare = false) => () => [...usualObjects().filter((o) => o.kind !== 'Node'), bare ? { ...node('heron'), spec: {}, status: {} } : node('heron', extra)]

const meta = {
  title: 'Node/NodeConditions',
  component: NodeConditions as never,
  render: panel(NodeConditions, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const dd = (canvas: any, term: string) => canvas.getByText(term, { selector: 'dt' }).nextElementSibling

export const Healthy: Story = {
  parameters: {
    app: {
      objects: with_({
        spec: { podCIDRs: ['10.42.0.0/24', '2001:db8:42::/64'] },
        status: { images: [{}, {}, {}], nodeInfo: { machineID: '0f1e2d3c4b5a69788796a5b4c3d2e1f0', systemUUID: '03aa02fc-0414-0593-0000-1a0700080009', bootID: '3f0c8a4e-1111-4222-8333-444455556666', kubeProxyVersion: 'v1.36.2' } },
      }),
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeletReady')).toBeVisible()
    await expect(dd(canvas, 'Pod CIDRs')).toHaveTextContent('10.42.0.0/24, 2001:db8:42::/64')
    await expect(dd(canvas, 'Cached images')).toHaveTextContent('3')
    await expect(dd(canvas, 'Schedulable')).toHaveTextContent('yes')
  },
}

export const NotReady: Story = {
  parameters: { app: { objects: with_(silent) } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Kubelet stopped posting node status.')).toHaveLength(4)
  },
}

export const Cordoned: Story = {
  args: { on: { kind: 'node', name: 'plover' } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'Schedulable')).toHaveTextContent('no, cordoned for maintenance'))
  },
}

/** The kubelet has not introduced itself yet. */
export const JustJoined: Story = {
  parameters: { app: { objects: with_({}, true) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No conditions reported')).toBeVisible()
    for (const term of ['Machine ID', 'Boot ID', 'Architecture', 'Container runtime', 'Pod CIDRs']) await expect(dd(canvas, term)).toHaveTextContent(/^—$/)
  },
}
