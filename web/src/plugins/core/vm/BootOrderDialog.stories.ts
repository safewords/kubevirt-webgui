import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { vm } from '@/test/fixtures/objects'
import { APP, closedAgain, opened, twice, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, never, theCluster, type Answer } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import BootOrderDialog from './BootOrderDialog.vue'

const meta = {
  title: 'Virtual machine/BootOrderDialog',
  component: BootOrderDialog as never,
  render: vmDialog(BootOrderDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const devices = () => theCluster().get(APP).spec.template.spec.domain.devices
const orders = () => Object.fromEntries([...devices().disks, ...devices().interfaces].map((d: any) => [d.name, d.bootOrder]))
const listed = () => screen.getAllByRole('checkbox').map((box) => box.closest('label')!.textContent!.trim())

/** By keyboard alone, the focus staying with the device that moved. */
export const Rearranged: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByRole('checkbox', { name: /Network default/ }))
    button('Move up Network default (PXE)').focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button('Move up Network default (PXE)')).toHaveFocus())
    await user.keyboard('{Enter}')
    // The first has nowhere up to go.
    await waitFor(() => expect(button('Move down Network default (PXE)')).toHaveFocus())
    await expect(screen.getByText('Network default (PXE) is now number 1 of 3')).toHaveAttribute('role', 'status')
    button('Move down Disk root (virtio)').focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button('Move up Disk root (virtio)')).toHaveFocus())
    await user.click(button('Save'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(orders()).toEqual({ default: 1, root: 2, cloudinit: undefined })
  },
}

/** A device that came or went meanwhile is shown before anything is saved. */
export const ChangedMeanwhile: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByRole('checkbox', { name: /cloudinit/ }))
    theCluster().change(APP, { spec: { template: { spec: { domain: { devices: { disks: [{ name: 'cloudinit', disk: {} }, { name: 'iso', bootOrder: 1, cdrom: {} }] } } } } } })
    await user.click(button('Save'))
    await expect(await screen.findByRole('alert')).toHaveTextContent(/Check the list/)
    await expect(listed()).toEqual(['1Disk cloudinit (virtio)', 'Network default (PXE)', '2CD/DVD iso (sata)'])
    await expect(calls('resource.patch')).toEqual([])
    await user.click(button('Save'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(orders()).toEqual({ cloudinit: 1, iso: 2, default: undefined })
  },
}

/** A disk goes in the moment before it is saved: the rest keeps its order. */
export const GoneAtTheLastMoment: Story = {
  parameters: {
    app: {
      gateway: {
        'resource.patch': ((request) => (calls('resource.patch').length === 1 ? (fail(409, 'Conflict', 'the object has been modified') as any)(request) : {})) as Answer,
        'resource.get': () => vm('web-1', { spec: { template: { spec: { domain: { devices: { disks: [{ name: 'cloudinit', disk: {} }] } } } } } }),
      },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByRole('checkbox', { name: /cloudinit/ }))
    await user.click(button('Save'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('resource.patch').at(-1)!.patch.spec.template.spec.domain.devices.disks).toEqual([{ name: 'cloudinit', disk: {}, bootOrder: 2 }])
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(422, 'Invalid', 'bootOrder must be unique') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(button('Save'))
    await expect(await screen.findByRole('alert')).toHaveTextContent('bootOrder must be unique')
    await user.click(button('Cancel'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Saving: Story = {
  parameters: { app: { gateway: { 'resource.patch': never } } },
  async play() {
    await opened()
    twice(button('Save'))
    await expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
    await expect(calls('resource.patch')).toHaveLength(1)
  },
}

/** A VM that boots from the network has no list of disks at all. */
export const NoDevices: Story = {
  parameters: { app: { objects: () => [vm('web-1', { spec: { template: { spec: { domain: { devices: null } } } } })] } },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByText('No disks or network devices')).toBeVisible()
    await user.click(button('Save'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
  },
}

export const LongNames: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: { objects: () => [vm('web-1', { spec: { template: { spec: { domain: { devices: { disks: Array.from({ length: 4 }, (_, i) => ({ name: `${'archive-of-the-old-site-'.repeat(2)}${i}`, bootOrder: i + 1, disk: {} })) } } } } } })] },
  },
}

export const Closed: Story = { play: closedAgain }
