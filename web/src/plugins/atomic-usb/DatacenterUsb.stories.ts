import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { DAY, HOUR, ago } from '@/test/fixtures/objects'
import { leasedOutside, usbClaim, usbGateway, usbObjects, usbReady } from '@/test/fixtures/usb'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import DatacenterUsb from './DatacenterUsb.vue'

const meta = {
  title: 'USB/DatacenterUsb',
  component: DatacenterUsb as never,
  render: panel(DatacenterUsb, { kind: 'datacenter' }),
  parameters: { layout: 'fullscreen', app: { objects: usbObjects, gateway: usbGateway } },
} satisfies Meta
export default meta
type Story = StoryObj

const count = (canvas: any, label: string) => canvas.getByText(label, { selector: '.text-fg-muted' }).nextElementSibling
const claims = (canvas: any) => within(canvas.getByRole('region', { name: 'USB claims' }))
const devices = (canvas: any) => within(canvas.getByRole('region', { name: 'USB devices' }))

export const Default: Story = {
  async play({ canvas }) {
    await canvas.findByText('Backup drive (1209:0002)')
    await waitFor(() => expect(count(canvas, 'Devices')).toHaveTextContent('5'))
    await expect(count(canvas, 'Available')).toHaveTextContent('3')
    await expect(count(canvas, 'Attached')).toHaveTextContent('1')
    await expect(count(canvas, 'Nodes with devices')).toHaveTextContent('3')
    await expect(count(canvas, 'Claims waiting')).toHaveTextContent('0')
    await expect(await claims(canvas).findByText('kestrel → heron')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Attach device to VM' }))
    await expect(await screen.findByRole('dialog', { name: 'Attach USB device' })).toBeVisible()
  },
}

/** A device leased to a program outside the cluster names it, and links to no machine. */
export const LeasedOutside: Story = {
  parameters: { app: { objects: () => [...usbReady(), ...leasedOutside()] } },
  async play({ canvas }) {
    await canvas.findByText('Card reader (1209:0006)')
    await waitFor(() => expect(claims(canvas).getByText('usb-relay/front-desk')).toBeVisible())
    await expect(devices(canvas).getByText('usb-relay/front-desk')).toBeVisible()
    await expect(canvas.queryByRole('link')).toBeNull()
    await expect(claims(canvas).getByText('Leased')).toHaveClass('text-ok')
    await expect(count(canvas, 'Claims waiting')).toHaveTextContent('0')
    await userEvent.click(claims(canvas).getByRole('button', { name: 'Detach' }))
    await expect(await screen.findByText(/Detach usb-1209-0006-99aa from usb-relay\/front-desk\?/)).toBeVisible()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create usbdeviceclaims', 'delete usbdeviceclaims'] } },
  async play({ canvas }) {
    await canvas.findByText('Backup drive (1209:0002)')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Attach device to VM' })).toBeDisabled())
    for (const name of ['Attach', 'Detach']) for (const button of canvas.getAllByRole('button', { name })) await expect(button).toBeDisabled()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list usbdevices', 'list usbdeviceclaims'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the USB devices')).toBeVisible()
    await expect(await canvas.findByText('You may not see the USB claims')).toBeVisible()
    const before = calls('watch').length
    for (const again of canvas.getAllByRole('button', { name: 'Try again' })) await userEvent.click(again)
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before + 1))
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch usbdevices': never, 'watch usbdeviceclaims': never } } },
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getAllByText('Loading…')).toHaveLength(2))
  },
}

/** Before the server has said what this person may list, nothing is known to be empty. */
export const PermissionsUnknown: Story = {
  parameters: { app: { gateway: { 'access.review': never } } },
  async play({ canvas }) {
    await canvas.findByText('Backup drive (1209:0002)')
    await expect(canvas.queryByText('No UsbDeviceClaims')).toBeNull()
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usbReady } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No USB devices discovered')).toBeVisible()
    await expect(await canvas.findByText('No UsbDeviceClaims')).toBeVisible()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
