import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { broken, closeDialog, instanceType, preference, press, screenOf } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { never } from '@/test/gateway'
import InstanceTypesPanel from './InstanceTypesPanel.vue'

const labels = (vendor: string) => ({ 'instancetype.kubevirt.io/vendor': vendor })
const objects = () => [
  ...usualObjects(),
  instanceType('u1.medium', { metadata: { labels: { ...labels('kubevirt.io'), 'instancetype.kubevirt.io/class': 'general.purpose' }, annotations: { 'instancetype.kubevirt.io/description': 'Physical CPU cores are shared fairly between the machines on a node, and a machine may use more than its share while others are idle.' } } }),
  instanceType('gn1.xlarge', { metadata: { labels: labels('kubevirt.io') }, spec: { cpu: { guest: 16, dedicatedCPUPlacement: true }, memory: { guest: '64Gi', hugepages: { pageSize: '1Gi' } }, gpus: [{ name: 'a' }], hostDevices: [{ name: 'b' }] } }),
  instanceType('gn1.2xlarge', { metadata: { annotations: { 'instancetype.kubevirt.io/displayName': 'Two GPUs' } }, spec: { cpu: { guest: 32, isolateEmulatorThread: true, numa: { guestMappingPassthrough: {} } }, memory: { guest: '128Gi', overcommitPercent: 20 }, gpus: [{ name: 'a' }, { name: 'b' }], hostDevices: [{ name: 'c' }, { name: 'd' }] } }),
  instanceType('build-box', { metadata: { labels: labels('example.com') }, spec: { cpu: null, memory: null } }, NAMESPACE),
  preference('debian', { metadata: { labels: labels('kubevirt.io') }, spec: { requirements: { cpu: { guest: 1 }, memory: { guest: '2Gi' } } } }),
  preference('windows.11', { spec: { devices: { preferredDiskBus: 'sata' }, firmware: { preferredUseEfi: true, preferredUseSecureBoot: true } } }, 'lab'),
  preference('bare', { metadata: { labels: { 'instancetype.kubevirt.io/required-cpu': '2', 'instancetype.kubevirt.io/required-memory': '1Gi' } }, spec: { devices: null, firmware: { preferredUseBios: true } } }),
  preference('fedora', { spec: { firmware: { preferredUseEfi: true } } }),
]

const meta = {
  title: 'Datacenter/InstanceTypesPanel',
  component: InstanceTypesPanel,
  render: screenOf(InstanceTypesPanel),
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    const row = (name: string) => within(canvas.getByRole('button', { name }).closest('tr')!)
    await canvas.findByRole('button', { name: 'gn1.xlarge' })
    await expect(row('gn1.xlarge').getByText('1 GPU')).toBeVisible()
    await expect(row('gn1.xlarge').getByText('1 host device')).toBeVisible()
    await expect(row('gn1.2xlarge').getByText('2 GPUs')).toBeVisible()
    await expect(row('gn1.2xlarge').getByText('2 host devices')).toBeVisible()
    await press('build-box')
    await expect(await screen.findByRole('dialog', { name: /build-box/ })).toBeVisible()
    await closeDialog()
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: 'Vendor' }), 'example.com')
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'u1.medium' })).toBeNull())
  },
}

export const Preferences: Story = {
  async play({ canvas }) {
    await press(/^Preferences/)
    await expect(canvas.getByRole('button', { name: /^Preferences/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(await canvas.findByRole('button', { name: 'windows.11' })).toBeVisible()
    await press('debian')
    await expect(await screen.findByRole('dialog', { name: /debian/ })).toBeVisible()
    await closeDialog()
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: 'Vendor' }), 'example.com')
    await expect(await canvas.findByText('No preferences from this vendor')).toBeVisible()
    await press(/^Instance types/)
    await expect(await canvas.findByRole('button', { name: 'build-box' })).toBeVisible()
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No instance types')).toBeVisible()
    await press(/^Preferences/)
    await expect(await canvas.findByText('No preferences')).toBeVisible()
  },
}
export const VendorWithoutTypes: Story = {
  parameters: { app: { objects: () => [instanceType('u1.medium'), preference('debian', { metadata: { labels: labels('kubevirt.io') } })] } },
  async play({ canvas }) {
    await canvas.findByRole('button', { name: 'u1.medium' })
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: 'Vendor' }), 'kubevirt.io')
    await expect(await canvas.findByText('No instance types from this vendor')).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineclusterinstancetypes': never, 'watch virtualmachineclusterpreferences': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}
/** The namespaces' own types fail alone, and the cluster's are still there. */
export const PartlyFailed: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstancetypes': broken, 'watch virtualmachinepreferences': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the instance types of the namespaces')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'u1.medium' })).toBeVisible()
    await press(/^Preferences/)
    await expect(await canvas.findByText('Could not load the preferences of the namespaces')).toBeVisible()
  },
}
export const MayNotSee: Story = {
  parameters: { app: { objects: usualObjects, denied: ['* virtualmachineclusterinstancetypes', '* virtualmachineclusterpreferences'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the cluster’s instance types')).toBeVisible()
    await expect(canvas.queryByText('No instance types')).toBeNull()
    await press(/^Preferences/)
    await expect(await canvas.findByText('You may not see the cluster’s preferences')).toBeVisible()
  },
}
export const NotServed: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('instancetype.kubevirt.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/does not serve instance types/)).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
