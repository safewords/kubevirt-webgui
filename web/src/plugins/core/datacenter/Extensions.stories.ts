import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { press, screenOf } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { hello } from '@/test/fixtures/session'
import { calls } from '@/test/gateway'
import Extensions from './Extensions.vue'

const meta = {
  title: 'Datacenter/Extensions',
  component: Extensions,
  render: screenOf(Extensions),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findAllByText('available')).toHaveLength(3)
    const kubevirt = canvas.getAllByText(/3 methods/)[1]
    await expect(kubevirt).toHaveTextContent('3 methods · 1 topic of KubeVirt')
    await userEvent.click(kubevirt)
    await expect(canvas.getByText('vm.migrate')).toBeVisible()
    await expect(canvas.getAllByText('active')).toHaveLength(2)
    await press('Re-scan cluster')
    await waitFor(() => expect(calls('cluster.discovery').at(-1)).toEqual({ refresh: true }))
  },
}
/** A cluster without metrics-server and the USB driver. */
export const NotAllAvailable: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('metrics.k8s.io', 'atomicusb.safewords.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('cluster lacks its APIs')).toBeVisible()
    await expect(await canvas.findByText(/^cluster lacks atomicusb/)).toBeVisible()
  },
}
let failing = false
export const RescanFails: Story = {
  parameters: {
    app: {
      gateway: {
        'cluster.discovery': () => {
          if (failing) throw { code: 'Timeout', status: 504, message: 'the API server did not answer' }
          return discoveryWithout()
        },
      },
    },
  },
  beforeEach: () => void (failing = false),
  async play({ canvas }) {
    failing = true
    await press('Re-scan cluster')
    await expect(await canvas.findByText('Could not load what the cluster offers')).toBeVisible()
    failing = false
    await press('Try again')
    await waitFor(() => expect(canvas.queryByText('Could not load what the cluster offers')).toBeNull())
  },
}
export const BeforeTheServerSpoke: Story = {
  parameters: { app: { connection: 'silent' } },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, parameters: { app: { hello } } }
