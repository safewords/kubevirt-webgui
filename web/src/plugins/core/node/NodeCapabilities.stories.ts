import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ago, node, usualObjects, vmi } from '@/test/fixtures/objects'
import { labellerLabels } from '@/test/fixtures/nodes'
import { panel } from '@/test/story'
import NodeCapabilities from './NodeCapabilities.vue'

const with_ = (extra: object) => () => [...usualObjects().filter((o) => o.kind !== 'Node'), node('heron', extra)]

const meta = {
  title: 'Node/NodeCapabilities',
  component: NodeCapabilities as never,
  render: panel(NodeCapabilities, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const dd = (canvas: any, term: string) => canvas.getByText(term, { selector: 'dt' }).nextElementSibling

export const Default: Story = {
  parameters: {
    app: {
      objects: () => [
        ...with_({
          metadata: { labels: labellerLabels, annotations: { 'kubevirt.io/heartbeat': ago(40_000) } },
          status: { capacity: { 'hugepages-2Mi': '4Gi', 'nvidia.com/gpu': '2', 'example.com/dongle': '1', 'example.com/gone': '1' }, allocatable: { 'hugepages-2Mi': '4Gi', 'nvidia.com/gpu': '2', 'example.com/dongle': '1' } },
        })(),
        vmi('burst', { spec: { domain: { memory: null, resources: { requests: { cpu: '1500m', memory: '8Gi' } } } } }),
        vmi('unspecified', { spec: { domain: { memory: null, resources: null } } }),
      ],
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /hugepages-2Mi Huge pages 4.0 GiB/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /nvidia.com\/gpu Accelerators 2/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /example.com\/gone Other devices 1 —/ })).toBeVisible()
    await expect(await canvas.findByRole('row', { name: /cpu Compute 32.0 cores 32.0 cores 1.50/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /memory Compute.*12.0 GiB/ })).toBeVisible()
    await expect(dd(canvas, 'TSC frequency')).toHaveTextContent('2.795 GHz (scalable)')
    const machines = canvas.getByRole('button', { name: /Machine types/ })
    await expect(machines).toHaveAttribute('aria-expanded', 'true')
    await expect(canvas.getByText('pc-q35-rhel9.6.0')).toBeVisible()
    await userEvent.click(machines)
    await expect(canvas.queryByText('pc-q35-rhel9.6.0')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: /CPU timer/ }))
    await expect(await canvas.findByText('tsc-frequency=2794748000')).toBeVisible()
  },
}

/** Advertised and at zero is not available; a thousand slots, written 1k, are. */
export const DevicesByNumber: Story = {
  parameters: { app: { objects: with_({ metadata: { labels: { 'cpu-timer.node.kubevirt.io/tsc-frequency': '2000000000' } }, status: { allocatable: { 'devices.kubevirt.io/kvm': '0', 'devices.kubevirt.io/sev': '1k' } } }) } },
  async play({ canvas }) {
    await waitFor(() => expect(dd(canvas, 'KVM')).toHaveTextContent('not advertised'))
    await expect(dd(canvas, 'AMD SEV')).toHaveTextContent('1000 slots')
    await expect(dd(canvas, 'TSC frequency')).toHaveTextContent('2.000 GHz')
  },
}

/** virt-handler looked at it and said no. */
export const CannotRunVms: Story = {
  parameters: { app: { objects: with_({ metadata: { labels: { 'kubevirt.io/schedulable': 'false' } } }) } },
  async play({ canvas }) {
    const notice = await canvas.findByText('Not schedulable for VMs')
    await expect(within(notice.parentElement!).getByText(/virt-handler reports it unschedulable/)).toBeVisible()
  },
}

/** KubeVirt has never looked at it, or it has only just joined. */
export const NoLabeller: Story = {
  parameters: { app: { objects: () => [...usualObjects().filter((o) => o.kind !== 'Node'), { ...node('heron'), metadata: { name: 'heron', uid: 'bare' }, status: {} }] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No KubeVirt node-labeller labels on this node.')).toBeVisible()
    await expect(canvas.getByText(/no virt-handler label/)).toBeVisible()
    await expect(dd(canvas, 'AMD SEV')).toHaveTextContent('not available')
  },
}

export const Phone: Story = {
  parameters: { app: { objects: with_({ metadata: { labels: labellerLabels } }) } },
  globals: { viewport: { value: 'phone320' } },
}
