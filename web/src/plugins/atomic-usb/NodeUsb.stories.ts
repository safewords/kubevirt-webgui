import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { usbClaim, usbGateway, usbObjects } from '@/test/fixtures/usb'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import NodeUsb from './NodeUsb.vue'

const meta = {
  title: 'USB/NodeUsb',
  component: NodeUsb as never,
  render: panel(NodeUsb, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen', app: { objects: usbObjects, gateway: usbGateway } },
} satisfies Meta
export default meta
type Story = StoryObj

const connected = (device: string, from: string, to: string) => ({ status: { phase: 'Attached', deviceName: device, sourceNode: from, connection: { state: 'Connected', node: to, deviceName: device, slot: 2, since: '2026-01-01T00:00:00Z' } } })

/** One of its own, and one that comes over the network for a guest here. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText(/1209:0003/)).toBeVisible()
    await expect(canvas.queryByText(/Backup drive/)).toBeNull()
    await expect(await canvas.findByText(/also receive 1 device forwarded from other nodes/)).toBeVisible()
    await expect(canvas.getByText('usb-1209-0001-a1b2c3d4 → web-1')).toBeVisible()
  },
}

export const SeveralForwarded: Story = {
  parameters: { app: { objects: () => [...usbObjects(), usbClaim('second', 'web-1', connected('usb-1209-0002-0f1e2d3c', 'kestrel', 'heron'))] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/also receive 2 devices forwarded/)).toBeVisible()
  },
}

/** A device plugged into the node its guest runs on is not forwarded from another. */
export const AttachedLocally: Story = {
  parameters: { app: { objects: () => [...usbObjects().filter((o) => o.kind !== 'UsbDeviceClaim'), usbClaim('here', 'web-1', connected('usb-1209-0003-heron-1-4', 'heron', 'heron'))] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/1209:0003/)).toBeVisible()
    await waitFor(() => expect(calls('watch').some((c) => c.resource === 'usbdeviceclaims')).toBe(true))
    await new Promise((r) => setTimeout(r, 100))
    await expect(canvas.queryByText(/forwarded from other nodes/)).toBeNull()
  },
}

export const Nothing: Story = {
  args: { on: { kind: 'node', name: 'plover' } },
  parameters: { app: { objects: () => usbObjects().filter((o) => o.kind !== 'UsbDevice') } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No USB devices discovered')).toBeVisible()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list usbdevices'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the USB devices')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').filter((c) => c.resource === 'usbdevices').length).toBeGreaterThan(1))
  },
}

export const Loading: Story = { parameters: { app: { gateway: { 'watch usbdevices': never } } } }
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
