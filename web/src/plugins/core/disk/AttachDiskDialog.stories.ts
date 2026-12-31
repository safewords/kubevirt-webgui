import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { realUser } from '../../../../.storybook/kit/user.js'
import { closed, dialog } from '@/test/story'
import { calls, fail, never, startTask, theCluster, type Answer } from '@/test/gateway'
import { dataVolume, NAMESPACE, pvc, usualObjects, vm, vmi } from '@/test/fixtures/objects'
import AttachDiskDialog from './AttachDiskDialog.vue'

const spare = pvc('spare')
const attached: Answer = ({ params }) => startTask('vm.hotplug', { kind: 'VirtualMachine', namespace: params.namespace, name: params.name }, `Hotplug ${params.claim} into ${params.namespace}/${params.name}`)
const meta = {
  title: 'Disk/AttachDiskDialog',
  component: AttachDiskDialog,
  render: dialog(AttachDiskDialog),
  args: { pvc: spare, dataVolume: dataVolume('spare') },
  parameters: { app: { objects: () => [...usualObjects(), spare], gateway: { 'vm.volume.add': attached } } },
} satisfies Meta<typeof AttachDiskDialog>
export default meta
type Story = StoryObj<typeof meta>

const box = () => within(screen.getByRole('dialog', { name: /^Attach/ }))
const field = (label: string) => box().getByLabelText<HTMLInputElement>(label)
const button = (name: string) => box().getByRole('button', { name })
const VM = `Virtual machine in ${NAMESPACE}`
/** The VMs are read after the dialog opens. */
const ready = () => waitFor(() => expect(within(field(VM)).getAllByRole('option').length).toBeGreaterThan(1))
const stored = (name: string) => theCluster().get({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name }).spec.template.spec

/** A stopped VM: the disk is written into its definition. */
export const Default: Story = {
  async play() {
    await ready()
    await expect(button('Attach')).toBeDisabled()
    await userEvent.selectOptions(field(VM), 'build-runner')
    await userEvent.selectOptions(field('Bus'), 'sata')
    await userEvent.click(button('Attach'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(stored('build-runner').volumes.at(-1)).toEqual({ name: 'spare', dataVolume: { name: 'spare' } })
    await expect(stored('build-runner').domain.devices.disks.at(-1)).toEqual({ name: 'spare', disk: { bus: 'sata' } })
    await expect(stored('build-runner').volumes.length).toBeGreaterThan(1)
  },
}
/** A claim without a DataVolume, as a CD. VirtIO has no CD drives. */
export const AsACdDrive: Story = {
  args: { dataVolume: null, vm: 'build-runner' },
  async play() {
    await ready()
    await userEvent.click(box().getByRole('checkbox', { name: /CD\/DVD/ }))
    await userEvent.click(button('Attach'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(stored('build-runner').volumes.at(-1)).toEqual({ name: 'spare', persistentVolumeClaim: { claimName: 'spare' } })
    await expect(stored('build-runner').domain.devices.disks.at(-1)).toEqual({ name: 'spare', cdrom: { bus: 'sata' } })
  },
}
export const AsAScsiCdDrive: Story = {
  args: { vm: 'build-runner' },
  async play() {
    await ready()
    await userEvent.selectOptions(field('Bus'), 'scsi')
    await userEvent.click(box().getByRole('checkbox', { name: /CD\/DVD/ }))
    await userEvent.click(button('Attach'))
    await waitFor(() => expect(stored('build-runner').domain.devices.disks.at(-1)).toEqual({ name: 'spare', cdrom: { bus: 'scsi' } }))
  },
}
/** A running VM gets it at once, on the only bus that can. */
export const RunningVm: Story = {
  args: { vm: 'web-1' },
  async play() {
    await ready()
    await waitFor(() => expect(field('Bus')).toHaveValue('scsi'))
    await expect(field('Bus')).toBeDisabled()
    await userEvent.selectOptions(field(VM), 'build-runner')
    await expect(field('Bus')).toHaveValue('virtio')
    await userEvent.click(box().getByRole('checkbox', { name: /CD\/DVD/ }))
    await userEvent.selectOptions(field(VM), 'web-1')
    await expect(box().queryByRole('checkbox')).toBeNull()
    button('Hotplug').click()
    button('Hotplug').click()
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('vm.volume.add')).toEqual([{ namespace: NAMESPACE, name: 'web-1', volume: 'spare', claim: 'spare', bus: 'scsi', dataVolume: true }])
    await expect(await screen.findByRole('dialog', { name: /^Task viewer/ })).toBeVisible()
  },
}
export const Problems: Story = {
  args: { vm: 'web-1' },
  async play() {
    await ready()
    await userEvent.clear(field('Device name'))
    await expect(field('Device name')).toHaveAccessibleDescription(/Lowercase letters/)
    await userEvent.type(field('Device name'), stored('web-1').volumes[0].name)
    await expect(field('Device name')).toHaveAccessibleDescription(/already has a device called/)
    await expect(button('Hotplug')).toBeDisabled()
  },
}
/** A disk of another VM that only one may have; and a VM that has it already. */
export const AlreadyUsed: Story = {
  args: { pvc: pvc('web-1-root', { spec: { accessModes: ['ReadWriteOnce'] } }), vm: 'web-1' },
  async play() {
    await ready()
    await expect(field(VM)).toHaveAccessibleDescription('web-1 already has this disk.')
    await expect(await box().findByRole('button', { name: 'Hotplug' })).toBeDisabled()
    await userEvent.selectOptions(field(VM), 'build-runner')
    await expect(box().getByText(/Already used by web-1, and the claim is not ReadWriteMany/)).toBeVisible()
  },
}
export const UnknownAccess: Story = {
  args: { pvc: pvc('web-1-root', { spec: { accessModes: null } }) },
  play: async () => expect(await box().findByText(/the claim is not ReadWriteMany/)).toBeVisible(),
}
export const NoVms: Story = {
  parameters: { app: { objects: () => [spare] } },
  play: async () => expect(field(VM)).toHaveAccessibleDescription('There are no VMs in this namespace.'),
}
export const BareVm: Story = {
  args: { vm: 'bare' },
  parameters: { app: { objects: () => [spare, vm('bare', { spec: { template: { spec: null }, dataVolumeTemplates: null } }), vmi('bare', { status: { phase: 'Scheduling' } })] } },
  async play() {
    await ready()
    await userEvent.click(button('Attach'))
    await waitFor(() => expect(stored('bare')?.domain.devices.disks).toEqual([{ name: 'spare', disk: { bus: 'virtio' } }]))
  },
}
/** Someone else changed the VM meanwhile: nothing of theirs is lost. */
export const Conflict: Story = {
  args: { vm: 'build-runner' },
  parameters: { app: { objects: () => [...usualObjects(), spare], gateway: { 'resource.patch': fail(409, 'Conflict', 'the object has been modified; please apply your changes to the latest version and try again') } } },
  async play() {
    await ready()
    await userEvent.click(button('Attach'))
    await expect(await box().findByText(/the object has been modified/)).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}
export const NoPermission: Story = {
  args: { vm: 'build-runner' },
  parameters: { app: { objects: () => [...usualObjects(), spare], denied: ['patch virtualmachines'] } },
  async play() {
    await ready()
    await userEvent.click(button('Attach'))
    await expect(await box().findByText(/cannot patch resource "virtualmachines"/)).toBeVisible()
  },
}
export const Attaching: Story = {
  args: { vm: 'web-1' },
  parameters: { app: { objects: () => [...usualObjects(), spare], gateway: { 'vm.volume.add': never } } },
  async play() {
    await ready()
    await userEvent.click(await box().findByRole('button', { name: 'Hotplug' }))
    await expect(button('Hotplug')).toBeDisabled()
    await expect(button('Cancel')).toBeDisabled()
  },
}
export const ClosedWithEscape: Story = {
  async play() {
    await (await realUser()).keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
export const Cancelled: Story = {
  async play() {
    await userEvent.click(button('Cancel'))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
export const LongNameOnAPhone: Story = {
  globals: { viewport: { value: 'phone320' } },
  args: { pvc: pvc('a-disk-with-a-name-that-is-as-long-as-a-name-may-be-in-kubernet'), vm: 'web-1' },
}
