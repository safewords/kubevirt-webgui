import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { usbDevice, usbGateway, usbObjects } from '@/test/fixtures/usb'
import { calls } from '@/test/gateway'
import { whereItIs } from '@/test/fixtures/route'
import { useUsb } from './store'
import UsbDevicesTable from './UsbDevicesTable.vue'

const devices = usbObjects().filter((o) => o.kind === 'UsbDevice')

const meta = {
  title: 'USB/UsbDevicesTable',
  component: UsbDevicesTable,
  args: { devices },
  parameters: { app: { objects: usbObjects, gateway: usbGateway } },
} satisfies Meta<typeof UsbDevicesTable>
export default meta
type Story = StoryObj<typeof meta>

const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>

export const Default: Story = {
  async play({ canvas }) {
    const drive = await row(canvas, /Backup drive/)
    await userEvent.click(drive)
    await expect(drive).toHaveClass('selected')
    await userEvent.click(within(drive).getByRole('button', { name: 'Attach' }))
    await expect(await screen.findByLabelText('Device')).toHaveValue('usb-1209-0002-0f1e2d3c')
  },
}

export const Detach: Story = {
  async play({ canvas }) {
    const radio = await row(canvas, /Serial radio/)
    await expect(within(radio).getByRole('link', { name: `${NAMESPACE}/web-1` })).toHaveAttribute('href', `/n/vm/${NAMESPACE}/web-1/usb`)
    await userEvent.click(within(radio).getByRole('link'))
    await waitFor(() => expect(whereItIs()).toBe(`/n/vm/${NAMESPACE}/web-1/usb`))
    await expect(radio).not.toHaveClass('selected')
    await waitFor(() => expect(useUsb().claims).toHaveLength(1))
    await userEvent.click(within(radio).getByRole('button', { name: 'Detach' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Detach' }))
    await waitFor(() => expect(calls('usb.detach')).toEqual([{ namespace: NAMESPACE, claim: 'web-1-radio' }]))
  },
}

/** The claim is in a namespace this person cannot list, and may still be theirs to end. */
export const DetachAnUnseenClaim: Story = {
  parameters: { app: { denied: ['list usbdeviceclaims'] } },
  async play({ canvas }) {
    await userEvent.click(within(await row(canvas, /Serial radio/)).getByRole('button', { name: 'Detach' }))
    await expect(await screen.findByText(/from virtual-machines\/web-1\?/)).toBeVisible()
  },
}

/** Class 00 means that each interface says for itself what it is. */
export const ClassOfItsInterfaces: Story = {
  async play({ canvas }) {
    await expect(within(await row(canvas, /Backup drive/)).getByText('08')).toBeVisible()
    await expect(within(await row(canvas, /1209:0003/)).getByText('ff')).toBeVisible()
  },
}

export const OnOneNode: Story = { args: { showNode: false } }
export const Loading: Story = { args: { devices: [], loading: true } }
export const Empty: Story = { args: { devices: [] } }

/** What the controller has not filled in yet, and names that go on. */
export const BareAndLong: Story = {
  args: {
    devices: [
      { ...usbDevice('usb-new', { spec: { product: null, manufacturer: null, serial: null } }), status: undefined },
      usbDevice('usb-long', { spec: { product: 'A measuring instrument with a very long product name '.repeat(3), serial: 'ABCDEFGH'.repeat(8) } }),
    ],
  },
  globals: { viewport: { value: 'phone320' } },
}
