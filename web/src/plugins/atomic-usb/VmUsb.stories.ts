import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { usbClaim, usbDevice, usbGateway, usbObjects, usbReady } from '@/test/fixtures/usb'
import { calls, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmUsb from './VmUsb.vue'

const meta = {
  title: 'USB/VmUsb',
  component: VmUsb as never,
  render: panel(VmUsb, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: usbObjects, gateway: usbGateway } },
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>
const confirmIt = async (name: string) => userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))

export const Attached: Story = {
  async play({ canvas }) {
    const claim = await row(canvas, /web-1-radio/)
    await expect(within(claim).getByText('Attached')).toBeVisible()
    await userEvent.click(within(claim).getByRole('button', { name: 'Detach' }))
    await expect(await screen.findByText(/Detach usb-1209-0001-a1b2c3d4 from virtual-machines\/web-1\?/)).toBeVisible()
    await confirmIt('Cancel')
    await expect(calls('usb.detach')).toEqual([])
    await userEvent.click(within(claim).getByRole('button', { name: 'Detach' }))
    await confirmIt('Detach')
    await expect(await canvas.findByText('No USB devices are claimed for this VM')).toBeVisible()
    await expect(calls('usb.detach')).toEqual([{ namespace: NAMESPACE, claim: 'web-1-radio' }])
  },
}

/** A running guest gets it at once, and a device with a serial is followed. */
export const AttachOne: Story = {
  async play({ canvas }) {
    const drive = await row(canvas, /Backup drive/)
    await userEvent.click(within(drive).getByRole('button', { name: 'Attach' }))
    await expect(await screen.findByText(/appears in the running guest right away/)).toBeVisible()
    await expect(screen.getByText(/follows the device to any node/)).toBeVisible()
    await confirmIt('Attach')
    await waitFor(() => expect(calls('usb.attach')).toEqual([{ namespace: NAMESPACE, vm: 'web-1', device: 'usb-1209-0002-0f1e2d3c' }]))
    await expect(await row(canvas, /web-1-usb-1209-0002-0f1e2d3c.*Pending/)).toBeVisible()
  },
}

/** Only what the button would do. */
export const DoubleClick: Story = {
  async play({ canvas }) {
    await userEvent.dblClick(await row(canvas, /Meter/))
    await userEvent.dblClick(await row(canvas, /Serial radio.*Available/))
    await expect(screen.queryByRole('dialog')).toBeNull()
    const adapter = await row(canvas, /1209:0003/)
    await userEvent.dblClick(adapter)
    await expect(await screen.findByText(/has no usable serial, so it is only recognised by its name/)).toBeVisible()
    await expect(adapter).toHaveClass('selected')
    await confirmIt('Cancel')
    await expect(calls('usb.attach')).toEqual([])
  },
}

/** KubeVirt opens the way in only for machines that ask for it. */
export const RedirectionIsOff: Story = {
  args: { on: { kind: 'vm', name: 'build-runner', namespace: NAMESPACE } },
  async play({ canvas }) {
    await expect(await canvas.findByText('USB redirection is not enabled on this VM')).toBeVisible()
    const drive = await row(canvas, /Backup drive/)
    await expect(within(drive).getByRole('button', { name: 'Attach' })).toBeDisabled()
    await userEvent.dblClick(drive)
    await expect(screen.queryByRole('dialog')).toBeNull()

    const enable = canvas.getByRole('button', { name: 'Enable' })
    await waitFor(() => expect(enable).toBeEnabled())
    await userEvent.click(enable)
    await confirmIt('Cancel')
    await userEvent.click(enable)
    await confirmIt('Enable')
    await waitFor(() => expect(canvas.queryByText('USB redirection is not enabled on this VM')).toBeNull())
    await expect(calls('resource.patch')).toHaveLength(1)

    await userEvent.click(within(await row(canvas, /Backup drive/)).getByRole('button', { name: 'Attach' }))
    await expect(await screen.findByText(/appears in the guest when the VM starts/)).toBeVisible()
    await confirmIt('Cancel')
  },
}

/** The setting is there, and the machine has been running since before. */
export const NeedsARestart: Story = {
  parameters: { app: { objects: () => usbObjects().map((o) => (o.kind === 'VirtualMachineInstance' && o.metadata.name === 'web-1' ? { ...o, spec: { ...o.spec, domain: { ...o.spec.domain, devices: {} } } } : o)) } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/the running instance predates it/)).toBeVisible()
    await userEvent.click(within(await row(canvas, /Backup drive/)).getByRole('button', { name: 'Attach' }))
    await expect(await screen.findByText(/appears in the guest after the VM is restarted/)).toBeVisible()
    await confirmIt('Cancel')
  },
}

/** Turning it on while the machine runs says that it takes a restart. */
export const EnableWhileRunning: Story = {
  args: { on: { kind: 'vm', name: 'windows-lab', namespace: 'lab' } },
  async play({ canvas }) {
    const enable = await canvas.findByRole('button', { name: 'Enable' })
    await waitFor(() => expect(enable).toBeEnabled())
    await userEvent.click(enable)
    await expect(await screen.findByText(/takes effect after the next restart/)).toBeVisible()
    await confirmIt('Cancel')
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create usbdeviceclaims', 'delete usbdeviceclaims', 'patch virtualmachines'] } },
  async play({ canvas }) {
    await waitFor(async () => expect(within(await row(canvas, /web-1-radio/)).getByRole('button', { name: 'Detach' })).toBeDisabled())
    const drive = await row(canvas, /Backup drive/)
    await expect(within(drive).getByRole('button', { name: 'Attach' })).toBeDisabled()
    await userEvent.dblClick(drive)
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

/** Neither list can be read: it does not say that nothing is attached. */
export const CannotRead: Story = {
  parameters: { app: { denied: ['list usbdevices', 'list usbdeviceclaims'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the USB claims')).toBeVisible()
    await expect(await canvas.findByText('You may not see the USB devices')).toBeVisible()
    await expect(canvas.queryByText('No USB devices are claimed for this VM')).toBeNull()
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

export const Empty: Story = {
  parameters: { app: { objects: usbReady } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No USB devices discovered')).toBeVisible()
    theCluster().add(usbDevice('usb-1209-0007-new', { spec: { productId: '0007', serial: 'NEW', product: 'Just plugged in' } }))
    await expect(await canvas.findByText('Just plugged in (1209:0007)')).toBeVisible()
  },
}

export const LongMessagesOnAPhone: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: () => [
        ...usbObjects(),
        usbClaim('a-claim-with-a-name-that-goes-on-for-about-as-long-as-allowed', 'web-1', { status: { phase: 'VMNotConfigured', message: 'VM needs spec.domain.devices.clientPassthrough: {} (set it in the VM template and restart)' } }),
      ],
    },
  },
}
