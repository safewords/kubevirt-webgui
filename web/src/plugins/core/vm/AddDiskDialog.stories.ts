import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { dataVolume, pvc, stoppedVm, storageClass, usualObjects, vm, vmi } from '@/test/fixtures/objects'
import { APP, INSTANCE, closedAgain, opened, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, startTask, theCluster, type Answer } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import AddDiskDialog from './AddDiskDialog.vue'

const meta = {
  title: 'Virtual machine/AddDiskDialog',
  component: AddDiskDialog as never,
  render: vmDialog(AddDiskDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const add = () => screen.getByRole('button', { name: 'Add' })
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement
const spec = () => theCluster().get(APP).spec
const plugged: Answer = ({ params }) => startTask('vm.volume.add', { kind: 'vm', namespace: params.namespace, name: params.name })
const stopped = (extra: object = {}) => ({ objects: () => [...usualObjects().filter((o) => o.metadata.name !== 'web-1' || !o.kind!.startsWith('VirtualMachine')), stoppedVm('web-1', extra)] })
const done = () => waitFor(() => expect(closed).toHaveBeenCalledWith(true))

/** Part of the VM: made with it and removed with it. */
export const NewDisk: Story = {
  parameters: { app: stopped() },
  async play() {
    const user = await realUser()
    await opened()
    await expect(field('Device name')).toHaveValue('disk0')
    await expect(await screen.findByRole('option', { name: 'Default (fast)' })).toBeInTheDocument()
    await user.fill(field('Size'), '20')
    await user.fill(field('Boot order'), '0')
    await user.click(add())
    await expect(screen.getByText(/That is 20 bytes/)).toBeVisible()
    await expect(screen.getByText('Use a whole number, 1 or more')).toBeVisible()
    await expect(field('Size')).toHaveFocus()
    await user.fill(field('Size'), '8Gi')
    await user.fill(field('Boot order'), '2')
    await user.selectOptions(field('Storage class'), 'archive')
    await user.selectOptions(field('Bus'), 'scsi')
    await user.click(add())
    await done()
    await expect(spec().dataVolumeTemplates.at(-1)).toEqual({ metadata: { name: 'web-1-disk0' }, spec: { source: { blank: {} }, storage: { storageClassName: 'archive', resources: { requests: { storage: '8Gi' } } } } })
    await expect(spec().template.spec.domain.devices.disks.at(-1)).toEqual({ name: 'disk0', bootOrder: 2, disk: { bus: 'scsi' } })
    await expect(spec().template.spec.volumes.at(-1)).toEqual({ name: 'disk0', dataVolume: { name: 'web-1-disk0' } })
  },
}

/** The disk is made first. When attaching it fails, trying again attaches that same one. */
export const AttachFailsOnce: Story = {
  parameters: {
    app: {
      gateway: {
        'vm.volume.add': ((request) => {
          const answer = calls('vm.volume.add').length === 1 ? fail(500, 'Internal', 'the node is busy') : plugged
          return typeof answer === 'function' ? answer(request) : answer
        }) as Answer,
      },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(field('Bus')).toBeDisabled()
    await expect(screen.getByText('Hot-plugged disks use the SCSI bus.')).toBeVisible()
    await user.click(add())
    await expect(await screen.findByRole('alert')).toHaveTextContent('the node is busy')
    await expect(screen.getByText(/was created, but it is not attached yet/)).toHaveTextContent('web-1-disk0')
    await expect(field('Device name')).toBeDisabled()
    await user.click(add())
    await done()
    await expect(calls('resource.create')).toHaveLength(1)
    await expect(calls('vm.volume.add')[1]).toMatchObject({ name: 'web-1', volume: 'disk0', claim: 'web-1-disk0', dataVolume: true, bus: 'scsi' })
  },
}

/** Hot-plugging is not possible at all: the disk already made goes into the definition instead. */
export const AttachRefused: Story = {
  parameters: { app: { gateway: { 'vm.volume.add': fail(403, 'Forbidden', 'HotplugVolumes feature gate is not enabled') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(add())
    await expect(await screen.findByRole('alert')).toHaveTextContent('feature gate')
    await user.click(screen.getByLabelText(/Hot-plug into/))
    await user.click(add())
    await done()
    await expect(spec().template.spec.volumes.at(-1)).toEqual({ name: 'disk0', dataVolume: { name: 'web-1-disk0' } })
    await expect(spec().dataVolumeTemplates?.some((t: any) => t.metadata.name === 'web-1-disk0') ?? false).toBe(false)
  },
}

export const ExistingDisk: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: () => [...usualObjects(), pvc('spare'), pvc('waiting', { status: { phase: 'Pending', capacity: null } }), pvc('new', { status: null })],
      gateway: { 'vm.volume.add': plugged },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByRole('button', { name: 'Existing disk' }))
    await expect(screen.getByRole('button', { name: 'Existing disk' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(add())
    await expect(await screen.findByText('Choose a disk')).toBeVisible()
    const labels = [...(field('Disk') as unknown as HTMLSelectElement).options].map((o) => o.label)
    await expect(labels).toEqual(expect.arrayContaining(['spare (40.0 GiB)', 'waiting (40.0 GiB, Pending)', 'new (40.0 GiB, Pending)', 'database-root (40.0 GiB, used by database)']))
    await expect(labels.join()).not.toContain('web-1-root')
    await user.selectOptions(field('Disk'), 'database-root')
    await expect(screen.getByText(/database has this disk too/)).toBeVisible()
    await user.selectOptions(field('Disk'), 'spare')
    await expect(screen.queryByText(/has this disk too/)).toBeNull()
    await user.click(add())
    await done()
    await expect(calls('vm.volume.add')).toEqual([expect.objectContaining({ claim: 'spare', dataVolume: false })])
    await expect(calls('resource.create')).toEqual([])
  },
}

/** It says who would share it. */
export const DiskOfTwoOthers: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), pvc('shared'), ...['build-runner', 'lab-1'].map((name) => stoppedVm(name, { spec: { template: { spec: { volumes: [{ name: 'data', persistentVolumeClaim: { claimName: 'shared' } }] } } } }))] } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByRole('button', { name: 'Existing disk' }))
    await user.selectOptions(field('Disk'), 'shared')
    await expect(screen.getByText(/build-runner, lab-1 have this disk too/)).toBeVisible()
  },
}

/** An image can be in many drives at once. */
export const Drive: Story = {
  args: { cdrom: true },
  parameters: {
    app: { objects: () => [vm('web-1'), vmi('web-1'), pvc('debian-13-iso'), ...['build-runner', 'lab-1'].map((name) => stoppedVm(name, { spec: { template: { spec: { volumes: [{ name: 'iso', persistentVolumeClaim: { claimName: 'debian-13-iso' } }] } } } }))] },
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByRole('dialog', { name: 'Add CD/DVD drive' })).toBeVisible()
    await expect(screen.getByText(/the drive appears after its next restart/)).toBeVisible()
    await user.selectOptions(field('Image (an ISO imported into a disk)'), 'debian-13-iso')
    await expect(screen.queryByText(/have this disk too/)).toBeNull()
    await user.click(add())
    await done()
    await expect(spec().template.spec.domain.devices.disks.at(-1)).toEqual({ name: 'cdrom0', cdrom: { bus: 'sata', readonly: true } })
    await expect(spec().template.spec.volumes.at(-1)).toEqual({ name: 'cdrom0', persistentVolumeClaim: { claimName: 'debian-13-iso' } })
  },
}

export const NothingToChoose: Story = {
  args: { cdrom: true },
  parameters: { app: { objects: () => [stoppedVm('web-1')], denied: ['watch storageclasses', 'list storageclasses'] } },
  async play() {
    await opened()
    await expect(screen.getByText(/No other disks in virtual-machines/)).toBeVisible()
  },
}

export const NamesInUse: Story = {
  parameters: {
    app: {
      objects: () => [
        stoppedVm('web-1', { spec: { dataVolumeTemplates: null, template: { spec: { volumes: [], domain: { devices: { disks: [{ name: 'root', bootOrder: 1 }] } } } } } }),
        dataVolume('web-1-disk0'),
        stoppedVm('web-2', { spec: { dataVolumeTemplates: [{ metadata: { name: 'web-1-data' } }] } }),
        storageClass('slow'),
      ],
      gateway: { 'watch storageclasses': ({ end }: any) => end({ code: 'Forbidden', message: 'storageclasses is forbidden', status: 403 }) },
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(await screen.findByText('The storage classes could not be listed.')).toBeVisible()
    await user.fill(field('Boot order'), '1')
    await user.click(add())
    await expect(await screen.findByText(/A disk named web-1-disk0 already exists/)).toBeVisible()
    await expect(screen.getByText('root has that place already')).toBeVisible()
    for (const [name, problem] of [['data', /web-1-data already exists/], ['root', /has a disk or volume with that name/], ['d'.repeat(63), 'Too long']] as const) {
      await user.fill(field('Device name'), name)
      await expect(await screen.findByText(problem)).toBeVisible()
    }
    await user.fill(field('Boot order'), '')
    await user.fill(field('Device name'), 'scratch')
    await user.click(add())
    await done()
    await expect(spec().dataVolumeTemplates).toHaveLength(1)
  },
}

/** Somebody else adds one of the same name in the moment before it is saved. */
export const AddedMeanwhile: Story = {
  parameters: { app: { ...stopped(), gateway: { 'resource.patch': fail(409, 'Conflict', 'the object has been modified'), 'resource.get': () => stoppedVm('web-1', { spec: { template: { spec: { volumes: [{ name: 'disk0', emptyDisk: {} }] } } } }) } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(add())
    await expect(await screen.findByRole('alert')).toHaveTextContent('Somebody else has just added disk0. Choose another name.')
    theCluster().change(APP, { spec: { template: { spec: { volumes: [{ name: 'disk0', emptyDisk: {} }] } } } })
    await user.click(add())
    await expect(await screen.findByText(/has a disk or volume with that name/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** It stops while the dialog is open: there is nothing left to plug into. */
export const StoppedMeanwhile: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByText('Hot-plug into the running VM')).toBeVisible()
    theCluster().delete(INSTANCE)
    await waitFor(() => expect(screen.queryByText('Hot-plug into the running VM')).toBeNull())
    await user.click(add())
    await done()
    await expect(calls('resource.patch')).toHaveLength(1)
  },
}

export const Closed: Story = { play: closedAgain }
