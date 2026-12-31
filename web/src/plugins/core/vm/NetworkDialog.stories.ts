import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { usualObjects, vm } from '@/test/fixtures/objects'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { APP, attachment, opened, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import NetworkDialog from './NetworkDialog.vue'

const meta = {
  title: 'Virtual machine/NetworkDialog',
  component: NetworkDialog as never,
  render: vmDialog(NetworkDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const press = (name: string) => screen.getByRole('button', { name })
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement
const spec = () => theCluster().get(APP).spec.template.spec
/** The usual cluster and an attachment, with `web-1` having these devices. */
const devices = (interfaces: object[], networks: object[], more: object = {}) => ({
  objects: () => [...usualObjects().filter((o) => o.metadata.name !== 'web-1'), attachment('vlan-20'), vm('web-1', { spec: { template: { spec: { networks, domain: { devices: { interfaces, ...more } } } } } })],
})
const done = () => waitFor(() => expect(closed).toHaveBeenCalledWith(true))

/** The first device: the pod network, behind its address. */
export const First: Story = {
  parameters: { app: devices([], [], { autoattachPodInterface: false }) },
  async play() {
    const user = await realUser()
    await opened()
    await expect(field('Name')).toHaveValue('net0')
    await expect(field('Binding')).toHaveValue('masquerade')
    await user.click(press('Add'))
    await done()
    await expect(spec().domain.devices).toMatchObject({ interfaces: [{ name: 'net0', model: 'virtio', masquerade: {} }] })
    await expect(spec().domain.devices).not.toHaveProperty('autoattachPodInterface')
    await expect(spec().networks).toEqual([{ name: 'net0', pod: {} }])
  },
}

export const Second: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: devices([{ name: 'default', masquerade: {} }], [{ name: 'default', pod: {} }]) },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByRole('option', { name: 'Pod network (in use)' })).toBeDisabled()
    await expect(field('Binding')).toHaveValue('bridge')
    await user.fill(field('Name'), 'default')
    await user.fill(field('MAC address'), 'nonsense')
    await user.click(press('Add'))
    for (const problem of ['This VM has a network device with that name', 'Choose a network attachment', 'Use aa:bb:cc:dd:ee:ff']) await expect(screen.getByText(problem)).toBeVisible()
    await user.fill(field('Name'), 'lan')
    await user.fill(field('Network attachment definition'), ' vlan-20 ')
    await user.fill(field('MAC address'), ' 02-00-00-AA-00-01 ')
    await user.selectOptions(field('Model'), 'e1000e')
    await user.click(field('Disconnect (link down)'))
    await user.click(press('Add'))
    await done()
    await expect(spec().domain.devices.interfaces.at(-1)).toEqual({ name: 'lan', bridge: {}, model: 'e1000e', macAddress: '02:00:00:aa:00:01', state: 'down' })
    await expect(spec().networks.at(-1)).toEqual({ name: 'lan', multus: { networkName: 'vlan-20' } })
  },
}

/** Another network brings a binding it can have. */
export const OtherNetwork: Story = {
  args: { name: 'default' },
  parameters: { app: devices([{ name: 'default', masquerade: {}, ports: [{ port: 80 }], state: 'down' }], [{ name: 'default', pod: {} }]) },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.queryByLabelText('Name')).toBeNull()
    await user.selectOptions(field('Network'), 'multus')
    await waitFor(() => expect(field('Binding')).toHaveValue('bridge'))
    await user.fill(field('Network attachment definition'), 'lab/vlan-30')
    await user.click(field('Disconnect (link down)'))
    await user.click(press('Save'))
    await done()
    await expect(spec().domain.devices.interfaces).toEqual([{ name: 'default', bridge: {}, ports: [{ port: 80 }], model: 'virtio' }])
    await expect(spec().networks).toEqual([{ name: 'default', multus: { networkName: 'lab/vlan-30' } }])
  },
}

/** What this form does not show is still there afterwards. */
export const KeepsTheRest: Story = {
  args: { name: 'default' },
  parameters: {
    app: devices(
      [{ name: 'default', binding: { name: 'l2bridge' }, model: 'ne2k_pci' }, { name: 'lan', bridge: {} }],
      [{ name: 'default', multus: { networkName: 'vlan-20', default: true } }, { name: 'lan', multus: { networkName: 'vlan-20' } }],
    ),
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByRole('option', { name: 'As it is (plugin: l2bridge)' })).toBeInTheDocument()
    await user.fill(field('MAC address'), '02:00:00:00:00:09')
    await user.click(press('Save'))
    await done()
    await expect(spec().domain.devices.interfaces[0]).toEqual({ name: 'default', binding: { name: 'l2bridge' }, model: 'ne2k_pci', macAddress: '02:00:00:00:00:09' })
    await expect(spec().networks[0]).toEqual({ name: 'default', multus: { networkName: 'vlan-20', default: true } })
  },
}

/** Back on the pod network, with the address range it had been given. */
export const PodNetwork: Story = {
  args: { name: 'default' },
  parameters: { app: devices([{ name: 'default', binding: { name: 'managedtap' } }], [{ name: 'default', pod: { vmNetworkCIDR: '10.9.0.0/24' } }]) },
  async play() {
    const user = await realUser()
    await opened()
    await user.selectOptions(field('Binding'), 'masquerade')
    await user.click(press('Save'))
    await done()
    await expect(spec().domain.devices.interfaces).toEqual([{ name: 'default', masquerade: {}, model: 'virtio' }])
    await expect(spec().networks).toEqual([{ name: 'default', pod: { vmNetworkCIDR: '10.9.0.0/24' } }])
  },
}

/** The pod network is given to another device while this one is being added. */
export const PodNetworkTaken: Story = {
  parameters: { app: devices([], []) },
  async play() {
    const user = await realUser()
    await opened()
    theCluster().change(APP, { spec: { template: { spec: { domain: { devices: { interfaces: [{ name: 'default', masquerade: {} }] } }, networks: [{ name: 'default', pod: {} }] } } } })
    await expect(await screen.findByRole('option', { name: 'Pod network (in use)' })).toBeDisabled()
    await user.click(press('Add'))
    await expect(await screen.findByText('Only one device can use the pod network')).toBeVisible()
  },
}

/** Somebody else adds one of the same name in the moment before it is saved. */
export const AddedMeanwhile: Story = {
  parameters: {
    app: {
      ...devices([], []),
      gateway: { 'resource.patch': fail(409, 'Conflict', 'the object has been modified'), 'resource.get': () => vm('web-1', { spec: { template: { spec: { domain: { devices: { interfaces: [{ name: 'net0', bridge: {} }] } } } } } }) },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(press('Add'))
    await expect(await screen.findByRole('alert')).toHaveTextContent('Somebody else has just added net0. Choose another name.')
  },
}

export const Removed: Story = {
  args: { name: 'lan' },
  parameters: { app: devices([{ name: 'lan', bridge: {} }], [{ name: 'lan', multus: { networkName: 'vlan-20' } }]) },
  async play() {
    const user = await realUser()
    await opened()
    theCluster().change(APP, { spec: { template: { spec: { domain: { devices: { interfaces: [] } }, networks: [] } } } })
    await user.selectOptions(field('Model'), 'e1000')
    await waitFor(async () => {
      await user.click(press('Save'))
      await expect(screen.getByRole('alert')).toHaveTextContent('Somebody else has removed lan.')
    })
    await expect(calls('resource.patch')).toEqual([])
  },
}

export const WithoutMultus: Story = {
  parameters: { app: { ...devices([], []), gateway: { 'cluster.discovery': () => discoveryWithout('k8s.cni.cncf.io') } } },
  async play() {
    await opened()
    await expect(screen.getByRole('option', { name: 'Multus attachment (Multus not installed)' })).toBeDisabled()
  },
}

export const Refused: Story = {
  parameters: {
    app: {
      ...devices([{ name: 'default', masquerade: {} }], [{ name: 'default', pod: {} }]),
      gateway: { 'resource.patch': fail(422, 'Invalid', 'network vlan-20 is not allowed here'), 'watch network-attachment-definitions': ({ end }: any) => end({ code: 'Forbidden', message: 'forbidden', status: 403 }) },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(await screen.findByText(/The attachments could not be listed/)).toBeVisible()
    await user.fill(field('Network attachment definition'), 'vlan-20')
    await user.click(press('Add'))
    await expect(await screen.findByRole('alert')).toHaveTextContent('network vlan-20 is not allowed here')
    await user.click(press('Cancel'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false))
  },
}
