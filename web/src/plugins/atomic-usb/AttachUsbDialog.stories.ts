import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { usbDevice, usbGateway, usbObjects } from '@/test/fixtures/usb'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import AttachUsbDialog from './AttachUsbDialog.vue'

const DEVICES = { apiVersion: 'atomicusb.safewords.io/v1alpha1', resource: 'usbdevices' }
const drive = 'usb-1209-0002-0f1e2d3c'
const adapter = 'usb-1209-0003-heron-1-4'
const theDevice = (name: string) => usbObjects().find((o) => o.metadata.name === name)

const meta = {
  title: 'USB/AttachUsbDialog',
  component: AttachUsbDialog as never,
  render: dialog(AttachUsbDialog),
  parameters: { app: { objects: usbObjects, gateway: usbGateway } },
} satisfies Meta
export default meta
type Story = StoryObj

const attach = () => within(screen.getByRole('dialog', { name: 'Attach USB device' })).getByRole('button', { name: 'Attach' })
const device = () => screen.getByLabelText<HTMLSelectElement>('Device')
const machine = () => screen.getByLabelText<HTMLSelectElement>('Virtual machine')
/** The machines take a moment to be listed. */
const choose = async (vm: string) => {
  await waitFor(() => expect(machine().querySelector(`option[value="${vm}"]`)).not.toBeNull())
  await userEvent.selectOptions(machine(), vm)
}

/** Nothing chosen yet. A device that is taken is not offered, one that is unplugged cannot be chosen. */
export const ChooseBoth: Story = {
  parameters: { app: { objects: () => [...usbObjects(), { ...usbDevice('usb-new', { spec: { product: 'Newcomer' } }), status: undefined }] } },
  async play() {
    await waitFor(() => expect(within(device()).getAllByRole('option')).toHaveLength(6))
    await expect(within(device()).queryByRole('option', { name: /Serial radio/ })).toBeNull()
    await expect(within(device()).getByRole('option', { name: /Licence key.*Unplugged/ })).toBeDisabled()
    await expect(within(device()).getByRole('option', { name: 'Newcomer (1209:0001), no node (not reported)' })).toBeDisabled()
    await waitFor(() => expect(attach()).toBeDisabled())
    await userEvent.selectOptions(device(), drive)
    await waitFor(() => expect(attach()).toBeDisabled())
    await choose(`${NAMESPACE}/web-1`)
    await expect(screen.getByText(/The device is on kestrel and web-1 runs on heron/)).toBeVisible()
    await userEvent.click(attach())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('usb.attach')).toEqual([{ namespace: NAMESPACE, vm: 'web-1', device: drive, follow: true }])
    await expect(await screen.findByRole('dialog', { name: /Attach USB/ })).toBeVisible()
  },
}

/** Opened from a device: pinned by name, because it has no serial. */
export const NoSerial: Story = {
  args: { device: theDevice(adapter) },
  async play() {
    await waitFor(() => expect(device()).toHaveValue(adapter))
    await expect(screen.getByRole('checkbox', { name: /Follow the device/ })).toBeDisabled()
    await expect(screen.getByText(/no usable serial/)).toBeVisible()
    await choose(`${NAMESPACE}/web-1`)
    await userEvent.type(screen.getByLabelText('Claim name (optional)'), 'front-panel')
    await userEvent.click(attach())
    await waitFor(() => expect(calls('usb.attach')).toEqual([{ namespace: NAMESPACE, vm: 'web-1', device: adapter, claim: 'front-panel', follow: false }]))
  },
}

export const NotFollowed: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'database' },
  async play() {
    const follow = await screen.findByRole('checkbox', { name: /Follow the device/ })
    await expect(follow).toBeChecked()
    await userEvent.click(follow)
    await userEvent.click(attach())
    await waitFor(() => expect(calls('usb.attach')[0].follow).toBe(false))
  },
}

export const WrongClaimName: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    const name = screen.getByLabelText('Claim name (optional)')
    await userEvent.type(name, 'Front Panel')
    await expect(await screen.findByText(/Lower case letters, digits and dashes/)).toBeVisible()
    await expect(name).toBeInvalid()
    await waitFor(() => expect(attach()).toBeDisabled())
    await userEvent.clear(name)
    await waitFor(() => expect(attach()).toBeEnabled())
  },
}

/** A VM without the setting takes the claim, and gets nothing until it is on. */
export const RedirectionIsOff: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'build-runner' },
  async play() {
    await expect(await screen.findByText(/USB redirection is off for build-runner/)).toBeVisible()
    await waitFor(() => expect(attach()).toBeEnabled())
  },
}

/** Somebody pulls it out, the node forgets it, and the dialog is still open. */
export const DeviceVanishes: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    theCluster().delete({ ...DEVICES, name: drive })
    await expect(await screen.findByText(/no longer in the cluster/)).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
    await userEvent.selectOptions(device(), adapter)
    await waitFor(() => expect(attach()).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const DeviceIsUnplugged: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    theCluster().change({ ...DEVICES, name: drive }, { status: { phase: 'Unplugged' } })
    await expect(await screen.findByText(/is unplugged/i)).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
  },
}

export const DeviceIsLost: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    theCluster().change({ ...DEVICES, name: drive }, { status: { phase: 'Lost' } })
    await expect(await screen.findByText(/stopped reporting this device/)).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
  },
}

export const DeviceIsTaken: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    theCluster().change({ ...DEVICES, name: drive }, { status: { attachedTo: { namespace: 'lab', vmName: 'windows-lab', claim: 'drive', claimUid: 'x', since: '2026-01-01T00:00:00Z' } } })
    await expect(await screen.findByText(/now attached to lab\/windows-lab/)).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
  },
}

export const Refused: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  parameters: { app: { gateway: { 'usb.attach': fail(404, 'ExtensionUnavailable', 'atomic-usb is not available: this cluster does not serve atomicusb.safewords.io/v1alpha1/usbdeviceclaims') } } },
  async play() {
    await waitFor(() => expect(attach()).toBeEnabled())
    await userEvent.click(attach())
    await expect(await screen.findByText(/atomic-usb is not available/)).toBeVisible()
    await waitFor(() => expect(attach()).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const NotAllowed: Story = {
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
  parameters: { app: { denied: ['create usbdeviceclaims'] } },
  async play() {
    await expect(await screen.findByText(`You may not attach devices to machines in ${NAMESPACE}.`)).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
  },
}

/** The list of devices cannot be read. */
export const NoDevices: Story = {
  parameters: { app: { denied: ['list usbdevices'] } },
  async play() {
    await expect(await screen.findByText('You may not see the USB devices')).toBeVisible()
    await waitFor(() => expect(attach()).toBeDisabled())
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').filter((c) => c.resource === 'usbdevices').length).toBeGreaterThan(1))
  },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  args: { device: theDevice(drive), namespace: NAMESPACE, vm: 'web-1' },
}
