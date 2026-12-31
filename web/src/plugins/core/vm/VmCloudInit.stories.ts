import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { NAMESPACE, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { APP } from '@/test/fixtures/machines'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import { loadYaml } from './yaml'
import VmCloudInit from './VmCloudInit.vue'

const meta = {
  title: 'Virtual machine/VmCloudInit',
  component: VmCloudInit as never,
  render: panel(VmCloudInit, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const drive = (source: object, kind = 'cloudInitNoCloud') => ({ spec: { template: { spec: { volumes: [{ name: 'root', emptyDisk: {} }, { name: 'seed', [kind]: source }] } } } })
const withDrive = (source: object, kind?: string) => ({ objects: () => [stoppedVm('web-1', drive(source, kind))] })
const source = () => {
  const volume = theCluster().get(APP).spec.template.spec.volumes.find((v: any) => v.cloudInitNoCloud ?? v.cloudInitConfigDrive)
  return volume.cloudInitNoCloud ?? volume.cloudInitConfigDrive
}
const change = (data: object) => theCluster().change(APP, drive(data))
const editor = (canvas: any, name: string) => canvas.findByRole('textbox', { name })
const button = (canvas: any, name: string | RegExp) => canvas.getByRole('button', { name })
/** What may be done is known a moment after the page is there. */
const press = async (canvas: any, name: string | RegExp) => {
  await waitFor(() => expect(button(canvas, name)).toBeEnabled())
  await userEvent.click(button(canvas, name))
}
const type = async (canvas: any, label: string, text: string) => {
  await waitFor(() => expect(canvas.getByLabelText(label)).toBeEnabled())
  await userEvent.clear(canvas.getByLabelText(label))
  if (text) await userEvent.type(canvas.getByLabelText(label), text)
}
const saved = () => waitFor(() => expect(screen.getByText('Cloud-init saved')).toBeVisible())

export const Settings: Story = {
  parameters: { app: { objects: () => [vm('web-1'), vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByLabelText('Hostname')).toHaveValue('web-1')
    await expect(canvas.getByText(/Changes reach the guest after the VM restarts/)).toBeVisible()
    await expect(button(canvas, 'Save')).toBeDisabled()
    await type(canvas, 'User', 'ada')
    // The VM changes all the time. What is typed here stays.
    theCluster().change(APP, { metadata: { annotations: { 'example.com/seen': 'now' } } })
    await type(canvas, 'Password', 'an-example')
    await type(canvas, 'Hostname', 'shop')
    await type(canvas, 'SSH public keys', 'ssh-ed25519 AAAAanotherexample ada@example.com')
    await expect(canvas.getByLabelText('Password')).toHaveAttribute('type', 'password')
    await press(canvas, 'Show the password')
    await expect(canvas.getByLabelText('Password')).toHaveAttribute('type', 'text')
    await userEvent.click(canvas.getByLabelText('Upgrade packages on first boot'))
    await press(canvas, 'Save')
    await saved()
    await expect(loadYaml(source().userData)).toEqual({ hostname: 'shop', fqdn: 'shop', ssh_authorized_keys: ['ssh-ed25519 AAAAanotherexample ada@example.com'], user: 'ada', password: 'an-example', chpasswd: { expire: false }, package_upgrade: true })
    await expect(source()).not.toHaveProperty('networkData')
    await waitFor(() => expect(button(canvas, 'Save')).toBeDisabled())
  },
}

export const StaticAddress: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: withDrive({ userData: '#cloud-config\n# keep me\nuser: ada\n' }, 'cloudInitConfigDrive') },
  async play({ canvas }) {
    await expect(await canvas.findByText(/ConfigDrive drive “seed”/)).toBeVisible()
    await waitFor(() => expect(canvas.getByLabelText('IP configuration')).toBeEnabled())
    await userEvent.selectOptions(canvas.getByLabelText('IP configuration'), 'static')
    await type(canvas, 'Gateway', 'router')
    await type(canvas, 'DNS servers', '1.1.1.1 quad9')
    await press(canvas, 'Save')
    await expect(canvas.getByText(/Use an address with its prefix/)).toBeVisible()
    await expect(canvas.getByText('quad9 is not an address')).toBeVisible()
    await waitFor(() => expect(canvas.getByLabelText('Address (CIDR)')).toHaveFocus())
    await expect(calls('resource.patch')).toEqual([])
    await type(canvas, 'Address (CIDR)', '192.0.2.20/24')
    await type(canvas, 'Gateway', '192.0.2.1')
    await type(canvas, 'DNS servers', '192.0.2.53')
    await press(canvas, 'Save')
    await saved()
    await expect(loadYaml(source().networkData)).toEqual({ version: 2, ethernets: { eth0: { match: { name: 'e*' }, addresses: ['192.0.2.20/24'], routes: [{ to: 'default', via: '192.0.2.1' }], nameservers: { addresses: ['192.0.2.53'] } } } })
    // Not touched, so not rewritten.
    await expect(source().userData).toBe('#cloud-config\n# keep me\nuser: ada\n')
  },
}

/** What is typed in one view is there in the other. */
export const BothViews: Story = {
  parameters: { app: withDrive({ userData: '#cloud-config\nruncmd: [ls]\n' }) },
  async play({ canvas }) {
    const user = await realUser()
    await type(canvas, 'User', 'ada')
    await press(canvas, /Raw user data/)
    const raw = await editor(canvas, 'User data')
    await expect(raw).toHaveTextContent('user: ada')
    await user.click(raw)
    await user.keyboard('{ControlOrMeta>}a{/ControlOrMeta}hostname: shop')
    await press(canvas, 'Settings')
    await expect(canvas.getByLabelText('Hostname')).toHaveValue('shop')
    await expect(canvas.getByLabelText('User')).toHaveValue('')
    await press(canvas, 'Revert')
    await expect(canvas.getByLabelText('Hostname')).toHaveValue('')
    await expect(button(canvas, 'Save')).toBeDisabled()
  },
}

/** A script is not settings: showing it as an empty form would have Save throw it away. */
export const Script: Story = {
  parameters: { app: withDrive({ userData: '#!/bin/sh\necho hello\n', networkData: 'version: 2\n' }) },
  async play({ canvas }) {
    const user = await realUser()
    await expect(await editor(canvas, 'User data')).toHaveTextContent('echo hello')
    await expect(canvas.getByText(/can only be edited raw/)).toBeVisible()
    await expect(button(canvas, 'Settings')).toBeDisabled()
    const network = await editor(canvas, 'Network config')
    await waitFor(() => expect(network).toHaveTextContent('version: 2'))
    await user.click(network)
    await user.keyboard('{ControlOrMeta>}a{/ControlOrMeta}{Backspace}')
    await press(canvas, 'Save')
    await saved()
    await expect(source()).toEqual({ userData: '#!/bin/sh\necho hello\n' })
  },
}

/** Somebody else changes another part, then the same one. */
export const ChangedMeanwhile: Story = {
  parameters: { app: withDrive({ userData: 'user: ada\n' }) },
  async play({ canvas }) {
    await type(canvas, 'User', 'bob')
    change({ userData: 'user: ada\n', networkData: 'ethernets: {eth0: {dhcp4: true}}' })
    await waitFor(() => expect(canvas.getByLabelText('IP configuration')).toHaveValue('dhcp'))
    await expect(canvas.getByLabelText('User')).toHaveValue('bob')
    await expect(canvas.queryByText(/Somebody else/)).toBeNull()
    change({ userData: 'user: eve\n', networkData: 'ethernets: {eth0: {dhcp4: true}}' })
    await expect(await canvas.findByText(/Somebody else changed this/)).toBeVisible()
    await expect(canvas.getByLabelText('User')).toHaveValue('bob')
    await press(canvas, 'Revert')
    await expect(canvas.getByLabelText('User')).toHaveValue('eve')
    await expect(canvas.queryByText(/Somebody else changed/)).toBeNull()
    // Nothing typed: it follows.
    change({ userData: '#!/bin/sh\n', networkData: 'ethernets: {eth0: {dhcp4: true}}' })
    await expect(await editor(canvas, 'User data')).toHaveTextContent('#!/bin/sh')
  },
}

/** The save is refused at first because the VM has just been changed, and what is there by then is not what was edited. */
export const ChangedAtTheLastMoment: Story = {
  parameters: {
    app: {
      ...withDrive({ userData: 'user: ada\n' }),
      gateway: {
        'resource.patch': fail(409, 'Conflict', 'the object has been modified'),
        'resource.get': () => stoppedVm('web-1', drive(calls('resource.get').length === 1 ? { userData: 'user: eve\n' } : {})),
      },
    },
  },
  async play({ canvas }) {
    await type(canvas, 'User', 'bob')
    await press(canvas, 'Save')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Somebody else has just changed the cloud-init settings')
    theCluster().change(APP, { spec: { template: { spec: { volumes: [] } } } })
    await expect(await canvas.findByText('No cloud-init drive')).toBeVisible()
  },
}

export const DriveGone: Story = {
  parameters: {
    app: {
      ...withDrive({ userData: 'user: ada\n' }),
      gateway: { 'resource.patch': fail(409, 'Conflict', 'the object has been modified'), 'resource.get': () => stoppedVm('web-1', { spec: { template: { spec: { volumes: [] } } } }) },
    },
  },
  async play({ canvas }) {
    await type(canvas, 'User', 'bob')
    await press(canvas, 'Save')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('has just removed the cloud-init drive')
  },
}

export const FromSecrets: Story = {
  parameters: { app: withDrive({ secretRef: { name: 'web-seed' }, networkDataSecretRef: { name: 'web-network' } }) },
  async play({ canvas }) {
    await expect(await canvas.findByText('The user data comes from the Secret web-seed. Edit the Secret to change it.')).toBeVisible()
    await expect(canvas.getByText(/network config comes from the Secret web-network/)).toBeVisible()
    await expect(canvas.getByLabelText('User')).toBeDisabled()
    await expect(canvas.getByLabelText('IP configuration')).toBeDisabled()
    await expect(button(canvas, 'Save')).toBeDisabled()
  },
}

export const NoDrive: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1', { spec: { template: { spec: { volumes: [{ name: 'cloudinitdisk', emptyDisk: {} }] } } } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No cloud-init drive')).toBeVisible()
    await press(canvas, 'Add a cloud-init drive')
    await expect(await canvas.findByText(/NoCloud drive “cloudinitdisk0”/)).toBeVisible()
    await expect(theCluster().get(APP).spec.template.spec.domain.devices.disks.at(-1)).toEqual({ name: 'cloudinitdisk0', disk: { bus: 'virtio' } })
  },
}

/** Somebody else is a moment earlier. */
export const AddedMeanwhile: Story = {
  parameters: {
    app: {
      objects: () => [stoppedVm('web-1', { spec: { template: { spec: { volumes: [] } } } })],
      gateway: { 'resource.patch': fail(409, 'Conflict', 'the object has been modified'), 'resource.get': () => stoppedVm('web-1') },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('No cloud-init drive')).toBeVisible()
    await press(canvas, 'Add a cloud-init drive')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Somebody else has just added one.')
  },
}

/** Allowed to look, not to change. */
export const ReadOnly: Story = {
  parameters: { app: { denied: ['patch virtualmachines'] } },
  async play({ canvas }) {
    await expect(await canvas.findByLabelText('User')).toBeDisabled()
    await press(canvas, /Raw user data/)
    await expect(await editor(canvas, 'User data')).toHaveTextContent('#cloud-config')
    await expect(button(canvas, 'Save')).toBeDisabled()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(422, 'Invalid', 'userdata exceeds 2048 bytes') } } },
  async play({ canvas }) {
    await type(canvas, 'User', 'ada')
    await press(canvas, 'Save')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('userdata exceeds 2048 bytes')
    await expect(button(canvas, 'Save')).toBeEnabled()
    await expect(canvas.getByLabelText('User')).toHaveValue('ada')
  },
}

export const Saving: Story = {
  parameters: { app: { gateway: { 'resource.patch': never } } },
  async play({ canvas }) {
    await type(canvas, 'User', 'ada')
    await press(canvas, 'Save')
    await expect(await canvas.findByRole('button', { name: 'Saving…' })).toBeDisabled()
  },
}

/** An instance that no VM stands behind. */
export const NoDefinition: Story = {
  parameters: { app: { objects: () => [vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Cloud-init belongs to a VirtualMachine definition.')).toBeVisible()
  },
}
