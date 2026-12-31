import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, waitFor } from 'storybook/test'
import { NAMESPACE, usualObjects, vm, vmi } from '@/test/fixtures/objects'
import { bridgedVm, networkObjects } from '@/test/fixtures/networks'
import { theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmNetwork from './VmNetwork.vue'

const meta = {
  title: 'Network/VmNetwork',
  component: VmNetwork as never,
  render: panel(VmNetwork, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  // As tall as it is: a page that scrolls is its container's to make reachable.
  parameters: { layout: 'padded', app: { objects: networkObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const VMI = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachineinstances', namespace: NAMESPACE, name: 'web-1' }
const cells = (canvas: any) => canvas.getAllByRole('row').slice(1).map((row: HTMLTableRowElement) => [...row.cells].map((c) => c.textContent!.trim()))
const others = () => usualObjects().filter((o) => o.metadata.name !== 'web-1')
const template = (spec: object) => ({ spec: { template: { spec } } })

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /^default masquerade pod network virtio 02:00:00:00:00:01 ★ 10.42.1.20 2001:db8:42::20 eth0 — domain, guest-agent$/ })).toBeVisible()
    await expect(canvas.getByText(/★ This MAC address is fixed/)).toBeVisible()
    await expect(canvas.queryByText(/once the QEMU guest agent is running/)).toBeNull()
    await expect(canvas.queryByText(/Off-subnet client NAT/)).toBeNull()
  },
}

/** On a VLAN, where the setting for clients from other subnets applies. */
export const Bridged: Story = {
  args: { on: { kind: 'vm', name: 'scada', namespace: NAMESPACE } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /^lan bridge Multus lan virtio 02:00:00:00:10:00 192.0.2.120 2001:db8:40::0 eth0/ })).toBeVisible()
    await expect(canvas.getByRole('heading', { name: /Off-subnet client NAT/ })).toBeVisible()
  },
}

/** Everything a definition may say, and what a guest reports on its own. */
export const EveryKind: Story = {
  parameters: {
    app: {
      objects: () => [
        ...others(),
        vm('web-1', template({
          domain: {
            devices: {
              interfaces: [
                { name: 'default', masquerade: {}, ports: [{ name: 'http', port: 80 }, { port: 53, protocol: 'UDP' }] },
                { name: 'card', sriov: {}, model: 'e1000e', state: 'down' },
                { name: 'plug', binding: { name: 'example-plugin' } },
                { name: 'loose' },
              ],
            },
          },
          networks: [{ name: 'default', pod: { vmNetworkCIDR: '10.0.9.0/24' } }, { name: 'card', multus: { networkName: 'lab/fast', default: true } }],
        })),
        vmi('web-1', { status: { interfaces: [{ name: 'default', mac: '02:00:00:00:00:09', ipAddress: '10.42.1.21', linkState: 'up' }, { name: 'added', mac: '02:00:00:00:00:0a' }, { interfaceName: 'docker0', mac: '02:42:00:00:00:01', ipAddresses: ['172.17.0.1'] }, { interfaceName: 'wg0', mac: '' }] } }),
      ],
    },
  },
  async play({ canvas }) {
    await canvas.findByText('loose')
    await expect(cells(canvas)).toEqual([
      ['default', 'masquerade', 'pod network (10.0.9.0/24)', 'virtio', '02:00:00:00:00:09', '10.42.1.21', '—', 'up', '—'],
      ['card', 'sriov', 'Multus lab/fast (default)', 'e1000e', '—', 'none reported', '—', 'down', '—'],
      ['plug', 'example-plugin', '—', 'virtio', '—', 'none reported', '—', '—', '—'],
      ['loose', '—', '—', 'virtio', '—', 'none reported', '—', '—', '—'],
      ['added', '—', '—', 'virtio', '02:00:00:00:00:0a', 'none reported', '—', '—', '—'],
    ])
    await expect(canvas.getByText('http 80/TCP')).toBeVisible()
    await expect(canvas.getByText('53/UDP')).toBeVisible()
    await expect(canvas.getByText('docker0 02:42:00:00:00:01 172.17.0.1')).toBeVisible()
    await expect(canvas.getByText(/once the QEMU guest agent is running/)).toBeVisible()
  },
}

export const Stopped: Story = {
  args: { on: { kind: 'vm', name: 'build-runner', namespace: NAMESPACE } },
  async play({ canvas }) {
    await expect(await canvas.findByText('not running')).toBeVisible()
    await expect(canvas.queryByText(/once the QEMU guest agent is running/)).toBeNull()
  },
}

/** Just started, with nothing reported yet. */
export const Starting: Story = {
  parameters: { app: { objects: () => [...others(), vm('web-1'), vmi('web-1', { status: { phase: 'Scheduling', interfaces: null } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('none reported')).toBeVisible()
  },
}

/** The guest shut itself down. Its last address is somebody else's by now. */
export const ShutDown: Story = {
  async play({ canvas }) {
    await canvas.findByText('10.42.1.20')
    theCluster().change(VMI, { status: { phase: 'Succeeded' } })
    await waitFor(() => expect(canvas.getByText('not running')).toBeVisible())
    await expect(canvas.queryByText('10.42.1.20')).toBeNull()
  },
}

export const NoDevices: Story = {
  parameters: { app: { objects: () => [...others(), vm('web-1', template({ domain: { devices: { interfaces: null } }, networks: null }))] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No network devices: the VM is isolated')).toBeVisible()
  },
}

/** An instance that no VirtualMachine owns is described by itself. */
export const InstanceAlone: Story = {
  parameters: { app: { objects: () => [...others(), vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /^default masquerade/ })).toBeVisible()
  },
}

export const Phone: Story = {
  args: { on: { kind: 'vm', name: 'scada', namespace: NAMESPACE } },
  parameters: { app: { objects: () => [bridgedVm('scada')] } },
  globals: { viewport: { value: 'phone320' } },
}
