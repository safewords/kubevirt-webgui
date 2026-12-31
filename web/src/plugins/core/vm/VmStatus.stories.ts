import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, waitFor } from 'storybook/test'
import { NAMESPACE, vmi } from '@/test/fixtures/objects'
import { APP } from '@/test/fixtures/machines'
import { theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmStatus from './VmStatus.vue'

const meta = {
  title: 'Virtual machine/VmStatus',
  component: VmStatus as never,
  render: panel(VmStatus, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
} satisfies Meta
export default meta
type Story = StoryObj

export const Running: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('running')).toBeVisible()
    theCluster().change(APP, { status: { printableStatus: 'WaitingForVolumeBinding' } })
    await expect(await canvas.findByText('waitingforvolumebinding')).toBeVisible()
  },
}

export const Paused: Story = {
  args: { on: { kind: 'vm', name: 'windows-lab', namespace: 'lab' } },
  async play({ canvas }) {
    await expect(await canvas.findByText('paused')).toBeVisible()
  },
}

/** An instance that no VM stands behind has only its phase to go by. */
export const Standalone: Story = {
  parameters: { app: { objects: () => [vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('running')).toBeVisible()
  },
}

/** Nothing is known yet, or it does not exist: nothing is said. */
export const Unknown: Story = {
  parameters: { app: { objects: () => [] } },
  async play({ canvasElement }) {
    await waitFor(() => expect(canvasElement.querySelector('h1')).not.toBeNull())
    await expect(canvasElement.querySelector('.chip')).toBeNull()
  },
}
