import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { load } from 'js-yaml'
import { realUser } from '../../../../.storybook/kit/user.js'
import { closed, dialog } from '@/test/story'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { instanceType, network, preference } from '@/test/fixtures/catalog'
import { dataSource, GIB, image, probed } from '@/test/fixtures/disks'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { NAMESPACE, node, pvc, usualObjects } from '@/test/fixtures/objects'
import CreateVmWizard from './CreateVmWizard.vue'

const catalog = () => [
  ...usualObjects(),
  instanceType('u1.small', 1, '2Gi'),
  instanceType('u1.medium', 1, '4Gi'),
  preference('debian', 'Debian'),
  preference('fedora'),
  network('lan'),
  ...image('installer', 'iso', '3Gi'),
  ...image('downloading', 'iso', '3Gi', { status: { phase: 'ImportInProgress', progress: '40.00%' } }),
  ...image('waiting', 'iso', '3Gi', { status: null }),
  ...image('debian-template', 'disk', '30Gi'),
  ...image('half-a-template', 'disk', '30Gi', { status: { phase: 'ImportInProgress' } }),
  ...image('new-template', 'disk', '30Gi', { status: null }),
  pvc('fedora-current', { status: { capacity: { storage: '25Gi' } } }, 'images'),
  dataSource('fedora'),
  dataSource('centos', { pvc: { namespace: 'images', name: 'centos-gone' } }, 'False'),
]

const meta = {
  title: 'Create/CreateVmWizard',
  component: CreateVmWizard,
  render: dialog(CreateVmWizard),
  parameters: { app: { objects: catalog } },
} satisfies Meta<typeof CreateVmWizard>
export default meta
type Story = StoryObj<typeof meta>

const wizard = () => within(screen.getByRole('dialog', { name: 'Create: Virtual Machine' }))
const go = (step: string) => userEvent.click(within(wizard().getByRole('navigation', { name: 'Steps' })).getByRole('button', { name: new RegExp(`^${step}`) }))
const field = (label: string) => wizard().getByLabelText<HTMLInputElement>(new RegExp(`^${label.replace(/[()]/g, '\\$&')}\\*?$`))
const fill = async (label: string, value: string) => {
  await userEvent.clear(field(label))
  if (value) await userEvent.type(field(label), value.replace(/[{[]/g, '$&$&'))
}
const choose = (label: string, value: string) => userEvent.selectOptions(field(label), value)
const press = (name: string | RegExp) => userEvent.click(wizard().getByRole('button', { name }))
const tick = (name: string | RegExp) => userEvent.click(wizard().getByRole('checkbox', { name }))
const pick = (name: string | RegExp) => userEvent.click(wizard().getByRole('radio', { name }))
/** What `vm.create` was asked for. */
const created = async () => {
  await waitFor(() => expect(calls('vm.create')).toHaveLength(1))
  return calls('vm.create')[0]
}

/** The shortest way: a name, and Next until Finish. */
export const Default: Story = {
  async play() {
    await waitFor(() => expect(field('Name')).toHaveFocus())
    await expect(field('Namespace')).toHaveValue('default')
    await choose('Namespace', NAMESPACE)
    await fill('Name', 'web-9')
    await fill('Description', 'Serves the docs.')
    await fill('Tags', 'Web, production')
    for (const step of ['OS', 'System', 'Disks', 'CPU', 'Memory', 'Network', 'Cloud-Init', 'Confirm']) {
      await press('Next')
      await waitFor(() => expect(wizard().getByRole('group', { name: new RegExp(`^${step}, step \\d of 9$`) })).toHaveFocus())
    }
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('container disk quay.io/containerdisks/fedora:latest')
    await press('Finish')
    const { vm, start, extraObjects } = await created()
    await expect(vm.metadata).toMatchObject({ name: 'web-9', namespace: NAMESPACE, labels: { 'tags.kubevirt-webgui/web': 'true', 'tags.kubevirt-webgui/production': 'true' } })
    await expect([start, extraObjects]).toEqual([true, []])
    // Tried first, so a refusal is shown here and not on the VM's page.
    await expect(calls('resource.create')).toEqual([expect.objectContaining({ dryRun: true, body: vm })])
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(await screen.findByRole('dialog', { name: /^Task viewer/ })).toBeVisible()
  },
}

/** Problems are named at the field, once the person has been there. */
export const NothingFilledIn: Story = {
  async play() {
    await expect(wizard().queryByText('A name is required')).toBeNull()
    await go('OS')
    await expect(wizard().getByRole('button', { name: 'General needs attention' })).toBeVisible()
    await go('Confirm')
    await expect(wizard().getByText('Some steps need attention')).toBeVisible()
    await expect(wizard().getByRole('button', { name: 'Finish' })).toBeDisabled()
    await press('General')
    await expect(field('Name')).toHaveAccessibleDescription('A name is required')
    await expect(field('Name')).toBeInvalid()

    for (const [name, problem] of [['Web 9', /lowercase letters/], ['x'.repeat(46), /at most 45/], ['web-1', /^A name is required|already exists/]] as const) {
      await fill('Name', name)
      if (name === 'web-1') await choose('Namespace', NAMESPACE)
      await expect(field('Name')).toHaveAccessibleDescription(problem)
    }
    await fill('Tags', 'über, web')
    await expect(field('Tags')).toHaveAccessibleDescription(/lowercase letters/)
    await press('Next')
    await press('Back')
    await expect(wizard().getByRole('group', { name: 'General, step 1 of 9' })).toHaveFocus()
  },
}

/** A disk that a removed VM left behind is not taken over. */
export const DiskLeftBehind: Story = {
  args: { preset: { namespace: NAMESPACE, source: 'blank' } },
  parameters: { app: { objects: () => [...catalog(), pvc('web-9-rootdisk')] } },
  async play() {
    await fill('Name', 'web-9')
    await waitFor(() => expect(field('Name')).toHaveAccessibleDescription(/A disk named web-9-rootdisk already exists/))
  },
}

/** A namespace that is not there yet is made on the way. */
export const NewNamespace: Story = {
  async play() {
    await fill('Name', 'web-9')
    await choose('Namespace', 'New namespace…')
    await waitFor(() => expect(field('Namespace')).toHaveFocus())
    await go('OS')
    await go('General')
    await expect(field('Namespace')).toHaveValue('')
    await choose('Namespace', 'New namespace…')
    await fill('Namespace', 'Green house')
    await expect(field('Namespace')).toHaveAccessibleDescription(/not a valid name|Lowercase letters/)
    await go('Confirm')
    await expect(wizard().getByText('Some steps need attention')).toBeVisible()
    await go('General')
    await fill('Namespace', 'greenhouse')
    await expect(field('Namespace')).toHaveAccessibleDescription(/it will be created/)
    await go('Confirm')
    await press('Validate (dry run)')
    await expect(await wizard().findByText(/greenhouse does not exist yet; it is created when you finish/)).toBeVisible()
    await press('Finish')
    await created()
    await expect(calls('resource.create').map((c) => c.resource)).toEqual(['namespaces', 'virtualmachines'])
    await expect(theCluster().get({ apiVersion: 'v1', resource: 'namespaces', name: 'greenhouse' })).toBeTruthy()
  },
}

export const NoPermission: Story = {
  parameters: { app: { objects: catalog, denied: ['create virtualmachines', 'create namespaces'] } },
  async play() {
    await fill('Name', 'web-9')
    await go('Confirm')
    await press('Finish')
    await expect(await wizard().findByText(/cannot create resource "virtualmachines"/)).toBeVisible()
    await expect(calls('vm.create')).toEqual([])
    await expect(closed).not.toHaveBeenCalled()
  },
}

/** Windows sets a handful of things, and choosing something else sets them back. */
export const Windows: Story = {
  args: { preset: { source: 'blank', namespace: 'lab' } },
  async play() {
    await fill('Name', 'office')
    await go('OS')
    await choose('Guest OS type', 'windows')
    await go('System')
    await expect(field('Firmware')).toHaveValue('uefi')
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).toBeChecked()
    await expect(wizard().getByRole('checkbox', { name: 'Add TPM' })).toBeChecked()
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(64)
    await expect(field('Bus')).toHaveValue('sata')
    await go('Memory')
    await expect(field('Memory (MiB)')).toHaveValue(4096)

    await go('OS')
    await choose('Guest OS type', 'other')
    await go('System')
    await expect(field('Firmware')).toHaveValue('bios')
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).not.toBeChecked()
    await go('Cloud-Init')
    await expect(wizard().getByRole('checkbox', { name: /Configure the guest/ })).toBeChecked()

    await go('OS')
    await choose('Guest OS type', 'windows')
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('UEFI + Secure Boot · q35 · TPM')
    await press('Finish')
    await expect((await created()).vm.spec.template.spec.domain.firmware).toEqual({ bootloader: { efi: { secureBoot: true } } })
  },
}

/** A container disk has no root disk to size, until another source needs one. */
export const WindowsFromAContainerDisk: Story = {
  async play() {
    await go('OS')
    await choose('Guest OS type', 'other')
    await choose('Guest OS type', 'windows')
    await go('System')
    await tick('Enable Secure Boot')
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('UEFI · q35 · TPM')
    await go('OS')
    await pick(/No media/)
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(64)
  },
}

export const WithoutInstanceTypes: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('instancetype.kubevirt.io') } } },
  async play() {
    await go('CPU')
    await expect(wizard().getByRole('radio', { name: 'Instance type' })).toBeDisabled()
  },
}

/** Secure Boot goes with UEFI: without it, it is off. */
export const System: Story = {
  async play() {
    await go('System')
    await choose('Firmware', 'uefi')
    await tick('Enable Secure Boot')
    await choose('Firmware', 'bios')
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).toBeDisabled()
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).not.toBeChecked()
    await tick('VGA display (noVNC console)')
    await expect(wizard().getByText(/can hang before it boots/)).toBeVisible()
    await tick('USB tablet input')
    await tick('Add TPM')
    await choose('Machine', 'pc-q35-rhel9.6.0')
    await go('General')
    await tick(/Run the VM as soon as/)
    await go('Confirm')
    await expect(wizard().queryByRole('button', { name: 'System needs attention' })).toBeNull()
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('BIOS · pc-q35-rhel9.6.0 · TPM')
    await expect(wizard().getByRole('checkbox', { name: 'Start after created' })).not.toBeChecked()
    await tick('Start after created')
  },
}

export const FromAnIso: Story = {
  async play() {
    await fill('Name', 'office')
    await go('OS')
    await pick(/Install from an ISO/)
    const list = field('ISO image')
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(4))
    await expect(within(list).getByRole('option', { name: /downloading \(ImportInProgress\)/ })).toBeDisabled()
    await expect(within(list).getByRole('option', { name: /waiting \(pending\)/ })).toBeDisabled()
    await go('Disks')
    await go('OS')
    await expect(field('ISO image')).toHaveAccessibleDescription('Choose an ISO image')
    await choose('ISO image', 'images/installer')
    await go('Cloud-Init')
    await expect(wizard().getByText(/Cloud-Init is not used/)).toBeVisible()
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('ISO images/installer (cloned into office-cdrom)')
    await press('Finish')
    const { vm } = await created()
    await expect(vm.spec.dataVolumeTemplates.map((t: any) => t.metadata.name)).toEqual(['office-cdrom', 'office-rootdisk'])
    await expect(vm.spec.template.spec.volumes.map((v: any) => v.name)).toEqual(['cdrom', 'rootdisk'])
  },
}

/** Choosing nothing again is a choice too. */
export const FromAnIsoAfterAll: Story = {
  args: { preset: { source: 'iso', iso: { namespace: 'images', name: 'installer', sizeGib: 3 } } },
  async play() {
    await go('OS')
    await waitFor(() => expect(field('ISO image')).toHaveValue('images/installer'))
    await choose('ISO image', '')
    await go('System')
    await expect(wizard().getByRole('button', { name: 'OS needs attention' })).toBeVisible()
    // What cloud-init was set to is still there for another source.
    await go('OS')
    await pick(/No media/)
    await go('Cloud-Init')
    await expect(wizard().getByRole('checkbox', { name: /Configure the guest/ })).toBeChecked()
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('network (PXE), then an empty disk')
  },
}

export const NoIsoImages: Story = {
  args: { preset: { source: 'iso' } },
  parameters: { app: { objects: usualObjects } },
  async play() {
    await go('OS')
    await expect(await wizard().findByText(/No ISO images yet/)).toBeVisible()
  },
}

export const LoadingTheLibrary: Story = {
  args: { preset: { source: 'iso' } },
  parameters: { app: { gateway: { 'watch datavolumes': never } } },
  async play() {
    await go('OS')
    await expect(await wizard().findByText('Loading the image library…')).toBeVisible()
    await expect(wizard().queryByText(/No ISO images yet/)).toBeNull()
  },
}

let down = true
export const LibraryFails: Story = {
  args: { preset: { source: 'iso' } },
  parameters: { app: { objects: catalog, gateway: { 'watch datavolumes': ({ emit, end }: any) => (down ? end({ status: 503, code: 'Unavailable', message: 'etcdserver: request timed out' }) : emit({ type: 'SYNC', items: image('installer', 'iso').slice(0, 1) })) } } },
  async play() {
    down = true
    await go('OS')
    await expect(await wizard().findByText('Could not load the image library')).toBeVisible()
    down = false
    await press('Try again')
    await waitFor(() => expect(within(field('ISO image')).getAllByRole('option')).toHaveLength(2))
  },
}

/** The server reads the image's size, and the root disk follows until the person sets it. */
export const FromAnAddress: Story = {
  parameters: { app: { objects: catalog, gateway: { 'datavolume.probe': ({ params }: any) => ({ ...(params.url.endsWith('.xz') ? { format: 'xz', fileSize: params.url.includes('odd') ? null : 700 * 1024 ** 2, virtualSize: null } : { format: 'qcow2', fileSize: 400 * 1024 ** 2, virtualSize: (params.url.includes('big') ? 50 : 3) * GIB }) }) } } },
  async play() {
    await fill('Name', 'web-9')
    await go('OS')
    await pick(/Import a disk image/)
    await go('Disks')
    await go('OS')
    await expect(field('Image URL')).toHaveAccessibleDescription('Enter the address of the disk image')
    await fill('Image URL', 'ftp://images.example.com/a.img')
    await expect(field('Image URL')).toHaveAccessibleDescription(/must start with http/)
    await fill('Image URL', 'https://images.example.com/appliance.ova')
    await expect(field('Image URL')).toHaveAccessibleDescription(/Extract the VMDK/)
    await expect(field('Image URL')).toBeInvalid()
    await fill('Image URL', 'https://images.example.com/debian.qcow2')
    await expect(field('Image URL')).toHaveAccessibleDescription(/QEMU image|Reading/)
    await waitFor(() => expect(field('Image URL')).toHaveAccessibleDescription(/3.0 GiB expanded: the root disk needs 3 GiB/), { timeout: 3000 })
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(3)
    await fill('Size (GiB)', '2')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/at least 3 GiB/)
    await fill('Size (GiB)', '40')

    await go('OS')
    await fill('Image URL', 'https://images.example.com/big.qcow2')
    await waitFor(() => expect(field('Image URL')).toHaveAccessibleDescription(/needs 50 GiB/), { timeout: 3000 })
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(50)
    await go('OS')
    await fill('Image URL', 'https://images.example.com/debian.qcow2')
    await waitFor(() => expect(field('Image URL')).toHaveAccessibleDescription(/needs 3 GiB/), { timeout: 3000 })
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(50)

    await go('OS')
    for (const [url, hint] of [['https://images.example.com/odd.xz', /^xz: the size inside/], ['https://images.example.com/a.xz', /^xz, 700.0 MiB: the size inside/]] as const) {
      await fill('Image URL', url)
      await waitFor(() => expect(field('Image URL')).toHaveAccessibleDescription(hint), { timeout: 3000 })
    }
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('disk image imported from https://images.example.com/a.xz')
    await press('Finish')
    await expect((await created()).vm.spec.dataVolumeTemplates[0].spec.source).toEqual({ http: { url: 'https://images.example.com/a.xz' } })
  },
}

/** A root disk is never smaller than what is copied onto it. */
export const Clone: Story = {
  async play() {
    await fill('Name', 'web-9')
    await go('OS')
    await pick(/Clone a disk/)
    const list = field('Source')
    await waitFor(() => expect(within(list).getByRole('option', { name: 'images/fedora' })).toBeEnabled())
    await expect(within(list).getByRole('option', { name: 'images/centos (not ready)' })).toBeDisabled()
    await expect(within(list).getByRole('option', { name: 'images/half-a-template (ImportInProgress)' })).toBeDisabled()
    await expect(within(list).getByRole('option', { name: 'images/new-template (pending)' })).toBeDisabled()
    await choose('Source', 'datasource|images|fedora')
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(25)
    await go('OS')
    await choose('Source', 'pvc|images|debian-template')
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(30)
    await fill('Size (GiB)', '10')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/at least 30 GiB, the size of the clone source/)
    // Away and back: the new root disk still fits.
    await go('OS')
    await pick(/Container disk/)
    await pick(/Clone a disk/)
    await choose('Preference', 'debian')
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('clone of disk images/debian-template')
    await press('Finish')
    const { vm } = await created()
    await expect(vm.spec.dataVolumeTemplates[0].spec).toMatchObject({ source: { pvc: { namespace: 'images', name: 'debian-template' } }, storage: { resources: { requests: { storage: '30Gi' } } } })
    await expect(vm.spec.preference.name).toBe('debian')
  },
}

/** Opened from the image library, on a golden image larger than the usual disk. */
export const CloneOfALargeImage: Story = {
  args: { preset: { source: 'clone', clone: { kind: 'datasource', namespace: 'images', name: 'fedora', sizeGib: 25 } } },
  async play() {
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(25)
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('clone of golden image images/fedora')
    await go('OS')
    await choose('Source', '')
    await expect(field('Source')).toHaveAccessibleDescription('Choose a disk or golden image to clone')
  },
}

/** The first disk of a container VM holds data. It stays that when the source changes. */
export const Disks: Story = {
  args: { preset: { url: 'https://images.example.com/later.img' } },
  parameters: { app: { objects: catalog, gateway: { 'datavolume.probe': probed('raw', 5 * GIB, 5 * GIB) } } },
  async play() {
    await go('Disks')
    await expect(wizard().getByText(/reset on every start/)).toBeVisible()
    await press('Add disk')
    await fill('Size (GiB)', '100')
    await waitFor(() => expect(field('Storage')).toHaveValue('fast'))
    await choose('Storage', 'archive')
    await choose('Cache', 'none')
    await choose('Access mode', 'ReadWriteMany')
    await choose('Volume mode', 'Block')
    await choose('Bus', 'scsi')
    await press('Add disk')
    await expect(wizard().getAllByLabelText(/^Storage$/)[1]).toHaveValue('archive')
    await press('Remove disk1')
    await fill('Size (GiB)', '')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/disk0: the size must be more than 0/)
    await fill('Size (GiB)', '100')

    await go('OS')
    await pick(/Import a disk image/)
    await go('Disks')
    await expect(wizard().getByText('rootdisk')).toBeVisible()
    await expect(wizard().getByText('imported from the URL')).toBeVisible()
    await expect(wizard().getAllByLabelText(/^Size/)[1]).toHaveValue(100)
    await go('OS')
    await pick(/Container disk/)
    await go('Disks')
    await expect(field('Size (GiB)')).toHaveValue(100)
    await go('OS')
    await fill('Image', '')
    await expect(field('Image')).toHaveAccessibleDescription('Enter a container disk image')
    await press('Debian 12')
    await expect(field('Image')).toHaveValue('quay.io/containerdisks/debian:12')
    await go('Cloud-Init')
    await expect(field('User')).toHaveValue('debian')
  },
}

export const InstanceTypes: Story = {
  async play() {
    await fill('Name', 'web-9')
    await go('Memory')
    await fill('Minimum request (MiB)', '9000')
    await go('CPU')
    await waitFor(() => expect(wizard().getByRole('radio', { name: 'Instance type' })).toBeEnabled())
    await pick('Instance type')
    await pick('Custom CPU and memory')
    await expect(field('Cores')).toBeVisible()
    await pick('Instance type')
    await go('Memory')
    await expect(wizard().getByText('Memory comes from the instance type.')).toBeVisible()
    await go('CPU')
    const list = wizard().getByRole('combobox', { name: /Instance type/ })
    await expect(list).toHaveAccessibleDescription('Choose an instance type')
    await userEvent.selectOptions(list, 'u1.medium')
    await go('Memory')
    await expect(wizard().getByText('Memory comes from the instance type: 4Gi.')).toBeVisible()
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('instance type u1.medium')
    await press('Finish')
    await expect((await created()).vm.spec.instancetype.name).toBe('u1.medium')
  },
}

const cpu = (name: string, host: string, ...models: string[]) => {
  const made = node(name)
  made.metadata.labels = { 'kubevirt.io/schedulable': 'true', [`host-model-cpu.node.kubevirt.io/${host}`]: 'true', ...Object.fromEntries(models.map((m) => [`cpu-model.node.kubevirt.io/${m}`, 'true'])) }
  return made
}
/** Nodes with different CPUs: a model they share keeps the VM movable. */
export const MixedCpus: Story = {
  parameters: { app: { objects: () => [cpu('heron', 'EPYC-Rome', 'EPYC-Rome-v4', 'Westmere'), cpu('kestrel', 'Skylake-Client', 'Skylake-Client', 'Westmere')] } },
  async play() {
    await go('CPU')
    await expect(wizard().getByText('This cluster has no instance types.')).toBeVisible()
    await expect(await wizard().findByText('Nodes have different CPUs')).toBeVisible()
    await fill('Type', 'EPYC-Rome')
    await expect(field('Type')).toHaveAccessibleDescription(/No node can run the CPU model EPYC-Rome; EPYC-Rome-v4 is available/)
    await fill('Type', '')
    await press('use Westmere')
    await expect(field('Type')).toHaveValue('Westmere')
    await fill('Cores', '0')
    await expect(field('Cores')).toHaveAccessibleDescription(/whole number of at least 1/)
    await fill('Cores', '4')
    await fill('Sockets', '2')
    await fill('Threads', '2')
    await expect(wizard().getByText('16 vCPU')).toBeVisible()
  },
}

export const MixedCpusWithoutACommonModel: Story = {
  parameters: { app: { objects: () => [cpu('heron', 'EPYC-Rome', 'EPYC-Rome-v4'), cpu('kestrel', 'Skylake-Client', 'Skylake-Client')] } },
  async play() {
    await go('CPU')
    await expect(await wizard().findByText('Nodes have different CPUs')).toBeVisible()
    await expect(wizard().queryByRole('button', { name: /^use / })).toBeNull()
  },
}

const arm = (name: string) => {
  const made = node(name)
  made.metadata.labels = { 'kubevirt.io/schedulable': 'true', 'kubernetes.io/arch': 'arm64' }
  return made
}
/** Nodes that are all arm64: another machine, UEFI, and the host's own CPU. */
export const Arm64: Story = {
  parameters: { app: { objects: () => [arm('heron'), arm('kestrel')] } },
  async play() {
    await fill('Name', 'gull')
    await go('System')
    await waitFor(() => expect(field('Machine')).toHaveValue('virt'))
    await expect(field('Firmware')).toHaveValue('uefi')
    await go('CPU')
    await expect(field('Type')).toHaveValue('host-passthrough')
    await go('Confirm')
    await press('Finish')
    const { vm } = await created()
    await expect(vm.spec.template.spec).toMatchObject({ architecture: 'arm64', domain: { machine: { type: 'virt' }, cpu: { model: 'host-passthrough' } } })
  },
}

/** The nodes are known only later: what was chosen by then stays. */
export const Arm64Later: Story = {
  parameters: { app: { objects: () => [] } },
  async play() {
    await go('System')
    await choose('Machine', 'pc-q35-rhel9.6.0')
    theCluster().add(arm('heron'))
    await waitFor(() => expect(field('Firmware')).toHaveValue('uefi'))
    await expect(field('Machine')).toHaveValue('pc-q35-rhel9.6.0')
  },
}

/** Windows, chosen before the nodes are known: no SATA, no e1000e and no Secure Boot on arm64. What was chosen by hand stays. */
export const Arm64Windows: Story = {
  args: { preset: { source: 'blank', namespace: 'lab' } },
  parameters: { app: { objects: () => [] } },
  async play() {
    await fill('Name', 'gull')
    await go('OS')
    await choose('Guest OS type', 'windows')
    await go('Network')
    await expect(field('Model')).toHaveValue('e1000e')
    await choose('Model', 'virtio')
    await go('Disks')
    await expect(field('Bus')).toHaveValue('sata')
    theCluster().add(arm('heron'))
    await waitFor(() => expect(field('Bus')).toHaveValue('scsi'))
    await go('System')
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).toBeDisabled()
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).not.toBeChecked()
    await go('Network')
    await expect(field('Model')).toHaveValue('virtio')

    // An x86 machine, chosen by hand, has them all.
    await go('System')
    await choose('Machine', 'q35')
    await expect(wizard().getByRole('checkbox', { name: 'Enable Secure Boot' })).toBeChecked()
    await go('Disks')
    await expect(field('Bus')).toHaveValue('sata')
    await go('System')
    await choose('Machine', 'virt')

    // Another system starts from what arm64 needs, too.
    await go('OS')
    await choose('Guest OS type', 'linux')
    await go('System')
    await expect(field('Firmware')).toHaveValue('uefi')
  },
}

export const Memory: Story = {
  async play() {
    await go('Memory')
    await fill('Memory (MiB)', '64')
    await expect(field('Memory (MiB)')).toHaveAccessibleDescription('Memory must be at least 128 MiB')
    await press('8 GiB')
    await expect(field('Memory (MiB)')).toHaveAccessibleDescription('8.0 GiB')
    await fill('Minimum request (MiB)', '9000')
    await expect(field('Minimum request (MiB)')).toHaveAccessibleDescription('The request cannot exceed the guest memory')
    await fill('Minimum request (MiB)', '0')
    await expect(field('Minimum request (MiB)')).toHaveAccessibleDescription('The request must be more than 0')
    await fill('Minimum request (MiB)', '')
    await expect(field('Minimum request (MiB)')).toBeValid()
  },
}

/** A setting the form no longer asks for does not stand in the way. */
export const Network: Story = {
  args: { preset: { namespace: NAMESPACE } },
  async play() {
    await fill('Name', 'web-9')
    await go('Network')
    await fill('MAC address', '02:00')
    await expect(field('MAC address')).toHaveAccessibleDescription(/must look like/)
    await choose('Pod network', 'none')
    await expect(field('MAC address')).toBeValid()
    await expect(field('Model')).toBeDisabled()
    await waitFor(() => expect(field('Secondary network')).toBeEnabled())
    await choose('Secondary network', 'lan')
    await expect(field('Model')).toBeEnabled()
    await choose('Model', 'e1000e')
    await go('Confirm')
    await expect(wizard().getByRole('row', { name: /^Network/ })).toHaveTextContent(/^Networklan$/)
    // Another namespace has other networks.
    await go('General')
    await choose('Namespace', 'lab')
    await go('Network')
    await expect(field('Secondary network')).toHaveAccessibleDescription(/No NetworkAttachmentDefinitions/)
    await go('Confirm')
    await expect(wizard().getByRole('row', { name: /^Network/ })).toHaveTextContent('none')
  },
}

/** The password goes into a Secret. It is not on screen, and not in the VM. */
export const CloudInit: Story = {
  args: { preset: { namespace: NAMESPACE } },
  async play() {
    await fill('Name', 'web-9')
    await go('Cloud-Init')
    await fill('User', '')
    await fill('Password', 'p@ss: "word" #1')
    await fill('SSH public keys', 'ssh-ed25519 AAAAexampleonly ada@example.com')
    await fill('Hostname', 'web.example.com')
    await fill('Packages', 'htop')
    await tick(/Install and start/)
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('user (image default), password, SSH keys')
    await expect(wizard().getByText(/the password is hidden here/)).toBeVisible()
    await expect(document.body).not.toHaveTextContent('p@ss')
    await press('Finish')
    const { vm, extraObjects } = await created()
    await expect(load(extraObjects[0].stringData.userdata)).toEqual({
      hostname: 'web', fqdn: 'web.example.com', password: 'p@ss: "word" #1', chpasswd: { expire: false }, ssh_pwauth: true,
      ssh_authorized_keys: ['ssh-ed25519 AAAAexampleonly ada@example.com'], package_update: true, packages: ['htop'],
    })
    await expect(JSON.stringify(vm)).not.toContain('p@ss')
  },
}

export const CustomUserData: Story = {
  async play() {
    await go('Cloud-Init')
    await pick('Custom user data')
    await fill('User data', '')
    await expect(field('User data')).toHaveAccessibleDescription('User data is empty')
    await userEvent.type(field('User data'), '#cloud-config')
    await go('Confirm')
    await expect(wizard().getByRole('region', { name: 'Summary' })).toHaveTextContent('custom user data')
    await go('Cloud-Init')
    await pick('Simple')
    await expect(field('User')).toBeVisible()
    await tick(/Configure the guest/)
    await go('Confirm')
    await expect(wizard().getByRole('row', { name: /^Cloud-Init/ })).toHaveTextContent('off')
  },
}

/** A dry run says what the API server thinks, until something changes. */
export const DryRun: Story = {
  args: { preset: { namespace: NAMESPACE } },
  async play() {
    await fill('Name', 'web-9')
    await go('Confirm')
    await press('Validate (dry run)')
    await expect(await wizard().findByText('The API server accepts this virtual machine.')).toBeVisible()
    await tick('Start after created')
    await waitFor(() => expect(wizard().queryByText('The API server accepts this virtual machine.')).toBeNull())
    await expect(calls('vm.create')).toEqual([])
  },
}

export const DryRunRefused: Story = {
  args: { preset: { namespace: NAMESPACE } },
  parameters: { app: { objects: catalog, gateway: { 'resource.create': fail(403, 'Forbidden', 'exceeded quota: virtual-machines, requested: count/virtualmachines=1, used: 4, limited: 4') } } },
  async play() {
    await fill('Name', 'web-9')
    await go('Confirm')
    await press('Validate (dry run)')
    await expect(await wizard().findByText(/exceeded quota/)).toBeVisible()
  },
}

/** The wizard stays, with the reason, when creating fails after all. */
export const CreateFails: Story = {
  args: { preset: { namespace: NAMESPACE } },
  parameters: { app: { objects: catalog, gateway: { 'vm.create': fail(503, 'Unavailable', 'the server is shutting down') } } },
  async play() {
    await fill('Name', 'web-9')
    await go('Confirm')
    await press('Finish')
    await expect(await wizard().findByText('the server is shutting down')).toBeVisible()
    await expect(wizard().getByRole('button', { name: 'Finish' })).toBeEnabled()
    await expect(closed).not.toHaveBeenCalled()
  },
}

/** While it is being created there is one of it, and nothing closes the wizard. */
export const Creating: Story = {
  args: { preset: { namespace: NAMESPACE } },
  parameters: { app: { objects: catalog, gateway: { 'vm.create': never } } },
  async play() {
    const user = await realUser()
    await fill('Name', 'web-9')
    await go('Confirm')
    const button = wizard().getByRole('button', { name: 'Finish' })
    button.click()
    button.click()
    await created()
    await expect(wizard().getByRole('button', { name: 'Finish' })).toBeDisabled()
    await expect(wizard().getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.keyboard('{Escape}')
    await expect(closed).not.toHaveBeenCalled()
  },
}

/** Nothing typed is lost to Escape, the X, Cancel or a click beside the dialog. */
export const Leaving: Story = {
  async play() {
    const user = await realUser()
    await fill('Name', 'web-9')
    await user.keyboard('{Escape}')
    const question = await screen.findByRole('dialog', { name: 'Discard this virtual machine?' })
    await waitFor(() => expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Discard/ })).toBeNull())
    await expect(field('Name')).toHaveValue('web-9')
    await press('Cancel')
    await userEvent.click(within(await screen.findByRole('dialog', { name: /Discard/ })).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const LeavingUntouched: Story = {
  async play() {
    await go('Disks')
    await press('Cancel')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** On a phone the steps are a row of icons above the form. */
export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    await expect(wizard().getByRole('heading', { name: 'General' })).toBeVisible()
    await fill('Name', 'a-machine-with-the-longest-name-that-is-allowed'.slice(0, 45))
    await fill('Description', 'A long description. '.repeat(10))
    await go('Disks')
    await press('Add disk')
    await go('Confirm')
    await expect(wizard().getByRole('heading', { name: 'Confirm' })).toBeVisible()
  },
}
