import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { DAY, HOUR, NAMESPACE, ago, usualObjects } from '@/test/fixtures/objects'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { bridgedVm, lanBridge, networkAttachment, networkObjects, service } from '@/test/fixtures/networks'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import DatacenterNetworks from './DatacenterNetworks.vue'

const meta = {
  title: 'Network/DatacenterNetworks',
  component: DatacenterNetworks as never,
  render: panel(DatacenterNetworks, { kind: 'datacenter' }),
  parameters: { layout: 'fullscreen', app: { objects: networkObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const table = async (canvas: any, name: string) => within(await canvas.findByRole('region', { name }))
const cells = (table: any) => table.getAllByRole('row').slice(1).map((row: HTMLTableRowElement) => [...row.cells].map((c) => c.textContent))
const onlyOwn = (resource: string) => ({ 'access.review': ({ params }: any) => params.checks.map((c: any) => ({ allowed: c.resource !== resource || !!c.namespace })) })

export const Default: Story = {
  async play({ canvas }) {
    await expect(await (await table(canvas, 'Secondary networks')).findByRole('row', { name: 'lan virtual-machines bridge br0 · VLAN 40 1' })).toBeVisible()
    const services = await table(canvas, 'Services exposing VMs')
    await expect(await services.findAllByRole('button', { name: 'virtual-machines/web-1' })).toHaveLength(2)
    // One that is in front of no machine is not about machines.
    await expect(services.queryByText('kubernetes')).toBeNull()
  },
}

export const KindsOfNetwork: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        networkAttachment('chained', { plugins: [{ type: 'macvlan', master: 'eth1' }, { type: 'tuning' }] }),
        networkAttachment('card', { type: 'sriov', ipam: { type: 'whereabouts' } }, { metadata: { annotations: { 'k8s.v1.cni.cncf.io/resourceName': 'example.com/fast_nic' } } }),
        networkAttachment('device', { type: 'host-device', device: 'eth2' }),
        networkAttachment('typo', '{ "type": "bridge", }'),
        networkAttachment('nothing', { plugins: [] }),
        networkAttachment('unset', {}, { spec: null }),
        service('waiting', 'web-1', undefined, { spec: { type: 'LoadBalancer' } }),
      ],
    },
  },
  async play({ canvas }) {
    const networks = await table(canvas, 'Secondary networks')
    await networks.findByText('chained')
    await expect(cells(networks)).toEqual([
      ['chained', NAMESPACE, 'macvlan', 'eth1', '', '0'],
      ['card', NAMESPACE, 'sriov', 'whereabouts', 'example.com/fast_nic', '0'],
      ['device', NAMESPACE, 'host-device', 'eth2', '', '0'],
      ['typo', NAMESPACE, 'invalid JSON', '', '', '0'],
      ['nothing', NAMESPACE, '—', '', '', '0'],
      ['unset', NAMESPACE, '—', '', '', '0'],
    ])
    await expect(await canvas.findByText('pending…')).toBeVisible()
  },
}

/** A network of the same name in another namespace is another network. */
export const SameNameTwice: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        lanBridge(),
        lanBridge('lab'),
        bridgedVm('here'),
        bridgedVm('there', {}, [{ name: 'net0', networkName: 'lab/lan' }]),
        bridgedVm('elsewhere', { metadata: { namespace: 'lab' } }),
        bridgedVm('templateless', { spec: { template: { spec: { networks: null } } } }),
      ],
    },
  },
  async play({ canvas }) {
    const networks = await table(canvas, 'Secondary networks')
    await waitFor(() => expect(cells(networks).map((c: string[]) => [c[1], c[5]])).toEqual([[NAMESPACE, '1'], ['lab', '2']]))
  },
}

export const WithoutMultus: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('k8s.cni.cncf.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Multus is not installed')).toBeVisible()
    await expect(calls('watch').some((c) => c.resource === 'network-attachment-definitions')).toBe(false)
    await expect(await canvas.findAllByRole('button', { name: 'virtual-machines/web-1' })).toHaveLength(2)
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch services': never, 'watch network-attachment-definitions': never } } },
  async play({ canvas }) {
    await waitFor(() => expect(calls('watch').some((c) => c.resource === 'services')).toBe(true))
    await expect(canvas.getAllByText('Loading…')).toHaveLength(2)
  },
}

/** Without the right to list everywhere, the namespaces they can reach are read one by one. */
export const OwnNamespacesOnly: Story = {
  parameters: { app: { gateway: onlyOwn('services') } },
  async play({ canvas }) {
    await expect(await canvas.findAllByRole('button', { name: 'virtual-machines/web-1' })).toHaveLength(2)
    await expect(calls('watch').filter((c) => c.resource === 'services').every((c) => c.namespace)).toBe(true)
  },
}

/** Five hours come before two days, though five is more than two. */
export const SortedByAge: Story = {
  parameters: { app: { objects: () => [...usualObjects(), ...([['weeks', 20 * DAY], ['hours', 5 * HOUR], ['days', 2 * DAY]] as const).map(([name, old]) => service(name, 'web-1', undefined, { metadata: { creationTimestamp: ago(old) } }))] } },
  async play({ canvas }) {
    const services = await table(canvas, 'Services exposing VMs')
    await services.findByText('weeks')
    await userEvent.click(services.getByRole('button', { name: 'Age' }))
    await waitFor(() => expect(cells(services).map((c: string[]) => c[1])).toEqual(['hours', 'days', 'weeks']))
    await userEvent.click(services.getAllByRole('button', { name: 'virtual-machines/web-1' })[0])
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No NetworkAttachmentDefinitions')).toBeVisible()
    await expect(await canvas.findByText('No VM is exposed through a Service')).toBeVisible()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list services', 'list network-attachment-definitions'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the secondary networks')).toBeVisible()
    await expect(await canvas.findByText('You may not see the services')).toBeVisible()
    const before = calls('watch').length
    for (const again of canvas.getAllByRole('button', { name: 'Try again' })) await userEvent.click(again)
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before + 1))
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }

/** Before the server has said what this person may list, nothing is known to be missing. */
export const PermissionsUnknown: Story = {
  parameters: { app: { gateway: { 'access.review': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).toHaveLength(2)
  },
}
