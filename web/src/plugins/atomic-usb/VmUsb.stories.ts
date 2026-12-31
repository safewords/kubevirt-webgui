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
