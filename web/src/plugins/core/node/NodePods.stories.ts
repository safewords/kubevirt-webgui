import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { nodePods } from '@/test/fixtures/nodes'
import { calls, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import { whereItIs } from '@/test/fixtures/route'
import NodePods from './NodePods.vue'

const meta = {
  title: 'Node/NodePods',
  component: NodePods as never,
  render: panel(NodePods, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen', app: { objects: () => [...usualObjects(), ...nodePods()] } },
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>

export const Default: Story = {
  async play({ canvas }) {
    await expect(within(await row(canvas, /virt-launcher-web-1/)).getByRole('link', { name: 'web-1' })).toHaveAttribute('href', `/n/vm/${NAMESPACE}/web-1`)
    await userEvent.click(canvas.getByRole('link', { name: 'web-1' }))
    await waitFor(() => expect(whereItIs()).toBe(`/n/vm/${NAMESPACE}/web-1`))
    for (const [pod, status, tone] of [
      ['importer', 'ImagePullBackOff', 'text-bad'],
      ['metrics', 'CrashLoopBackOff', 'text-bad'],
      ['leaving', 'Terminating', 'text-info'],
      ['old-job', 'Succeeded', 'text-ok'],
      ['starting', 'Pending', 'text-info'],
    ]) {
      await expect(within(await row(canvas, new RegExp(pod))).getByText(status)).toHaveClass(tone)
    }
    const which = canvas.getByRole('combobox', { name: 'Which pods' })
    await userEvent.selectOptions(which, 'vms')
    await waitFor(() => expect(canvas.getAllByRole('row')).toHaveLength(2))
    await userEvent.selectOptions(which, 'system')
    await waitFor(() => expect(canvas.queryByText(/virt-launcher-web-1/)).toBeNull())
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list pods'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the pods of this node')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').filter((c) => c.resource === 'pods')).toHaveLength(2))
  },
}

export const Loading: Story = { parameters: { app: { gateway: { 'watch pods': never } } } }

export const Empty: Story = {
  args: { on: { kind: 'node', name: 'plover' } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No pods')).toBeVisible()
    // As a pod that has only just been made: no status, no times, an old label.
    theCluster().add({ apiVersion: 'v1', kind: 'Pod', metadata: { name: 'brand-new', namespace: 'lab', uid: 'brand-new', labels: { 'kubevirt.io/domain': 'old-vm' } }, spec: { nodeName: 'plover' } })
    await expect(within(await row(canvas, /brand-new/)).getByText('Unknown')).toBeVisible()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
