import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { condition, NAMESPACE, pvc, stoppedVm, vm, vmi, usualObjects } from '@/test/fixtures/objects'
import { APP, INSTANCE, scrollable } from '@/test/fixtures/machines'
import { calls, fail, startTask, theCluster, type Answer } from '@/test/gateway'
import { panel } from '@/test/story'
import VmHardware from './VmHardware.vue'

const meta = {
  title: 'Virtual machine/VmHardware',
  component: VmHardware as never,
  render: panel(VmHardware, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
  afterEach: scrollable,
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: string | RegExp) => canvas.findByRole('button', { name })
const button = (canvas: any, name: string) => canvas.getByRole('button', { name })
const ready = (canvas: any, name: string) => waitFor(() => expect(button(canvas, name)).toBeEnabled())
/** Choose from the Add menu. */
async function choose(canvas: any, name: string) {
  await ready(canvas, 'Add')
  await userEvent.click(button(canvas, 'Add'))
  await userEvent.click(canvas.getByRole('button', { name }))
}
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name })
const cancel = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
const spec = () => theCluster().get(APP).spec.template.spec

const EVERYTHING = {
  disks: [{ name: 'root', disk: { bus: 'virtio' } }, { name: 'iso', cdrom: { bus: 'sata' } }],
  tpm: { persistent: true },
  rng: {},
  watchdog: { name: 'dog', i6300esb: { action: 'reset' } },
  gpus: [{ name: 'gpu0', deviceName: 'example.com/gpu' }],
  hostDevices: [{ name: 'key', deviceName: 'example.com/security-key' }],
  inputs: [{ name: 'tablet', type: 'tablet', bus: 'usb' }],
  filesystems: [{ name: 'share', virtiofs: {} }],
}
const equipped = { app: { objects: () => [stoppedVm('web-1', { spec: { template: { spec: { domain: { devices: EVERYTHING } } } } }), pvc('web-1-root')] } }

/** Every kind of device can be opened, by keyboard and by a double-click. */
export const Everything: Story = {
  parameters: equipped,
  async play({ canvas }) {
    await ready(canvas, 'Add')
    for (const [name, title] of [['Memory', 'Memory'], ['Processors', 'Processors'], ['BIOS', 'BIOS'], ['Machine', 'Machine'], ['Display', 'Display'], ['Hard Disk (virtio: root)', 'Edit Hard Disk root'], ['Network Device (default)', /network/i], ['TPM State', 'TPM State'], ['Watchdog', 'Watchdog']] as const) {
      ;(await row(canvas, name)).focus()
      await userEvent.keyboard('{Enter}')
      await expect(await row(canvas, name)).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(button(canvas, 'Edit'))
      await dialog(title)
      await cancel()
    }
    await userEvent.dblClick(await row(canvas, 'Memory'))
    await dialog('Memory')
    await cancel()
    // What cannot be changed says so by its buttons, and does nothing on a double-click.
    await userEvent.dblClick(await row(canvas, 'Filesystem (share)'))
    await expect(screen.queryByRole('dialog')).toBeNull()
    await expect(button(canvas, 'Edit')).toBeDisabled()
    await expect(button(canvas, 'Remove')).toBeDisabled()
  },
}

export const RemoveDevices: Story = {
  parameters: equipped,
  async play({ canvas }) {
    await ready(canvas, 'Add')
    for (const [name, title] of [['Hard Disk (virtio: root)', 'Remove disk root from web-1'], ['Network Device (default)', 'Remove network device default from web-1'], ['TPM State', 'Remove the TPM from web-1'], ['Watchdog', 'Remove the watchdog from web-1'], ['GPU (gpu0)', 'Remove GPU gpu0 from web-1'], ['PCI/USB Device (key)', 'Remove host device key from web-1'], ['Input (tablet)', 'Remove input device tablet from web-1']]) {
      await userEvent.click(await row(canvas, name))
      await userEvent.click(button(canvas, 'Remove'))
      await userEvent.click(within(await dialog(title)).getByRole('button', { name: 'Remove' }))
      await waitFor(() => expect(canvas.queryByRole('button', { name })).toBeNull())
    }
    await userEvent.click(await row(canvas, 'VirtIO RNG'))
    await userEvent.click(button(canvas, 'Remove'))
    await waitFor(() => expect(spec().domain.devices).not.toHaveProperty('rng'))
    await expect(button(canvas, 'Remove')).toBeDisabled()
  },
}

export const AddDevices: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1', { spec: { template: { spec: { domain: { devices: { rng: null, tpm: null, watchdog: null } } } } } })] } },
  async play({ canvas }) {
    for (const [item, title] of [['Hard Disk', /disk/i], ['CD/DVD Drive', /CD/], ['Network Device', /network/i], ['TPM State', 'TPM State'], ['Watchdog', 'Watchdog']] as const) {
      await choose(canvas, item)
      await dialog(title)
      await cancel()
    }
    await choose(canvas, 'VirtIO RNG')
    await expect(await row(canvas, 'VirtIO RNG')).toBeVisible()
  },
}

/** Growing a disk changes its claim, not the VM, and needs the right to that. */
export const ResizeDisk: Story = {
  parameters: { app: { denied: ['patch virtualmachines'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Read-only: you may not change this VM.')).toBeVisible()
    await userEvent.click(await row(canvas, 'Memory'))
    await expect(button(canvas, 'Resize disk')).toBeDisabled()
    await userEvent.click(await row(canvas, /^Hard Disk .*root/))
    await ready(canvas, 'Resize disk')
    await expect(button(canvas, 'Edit')).toBeDisabled()
    await userEvent.dblClick(await row(canvas, /^Hard Disk .*root/))
    await expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(button(canvas, 'Resize disk'))
    await dialog('Resize disk root')
    await cancel()
  },
}

export const MayNotResize: Story = {
  parameters: { app: { denied: ['patch persistentvolumeclaims'] } },
  async play({ canvas }) {
    await ready(canvas, 'Add')
    await userEvent.click(await row(canvas, /^Hard Disk .*root/))
    await ready(canvas, 'Edit')
    await new Promise((done) => setTimeout(done, 100))
    await expect(button(canvas, 'Resize disk')).toBeDisabled()
  },
}

/** Its claim was deleted under the VM, or may not be seen: there is nothing to resize. */
export const ClaimGone: Story = {
  parameters: { app: { objects: () => usualObjects().filter((o) => o.kind !== 'PersistentVolumeClaim') } },
  async play({ canvas }) {
    await ready(canvas, 'Add')
    await userEvent.click(await row(canvas, /^Hard Disk .*root/))
    await ready(canvas, 'Edit')
    await expect(button(canvas, 'Resize disk')).toBeDisabled()
  },
}

const pending = (message = '') => vm('web-1', { spec: { template: { spec: { domain: { memory: { guest: '8Gi' } } } } }, status: { conditions: [condition('RestartRequired', 'True', '', message)] } })

export const RestartRequired: Story = {
  parameters: { app: { objects: () => [pending(), vmi('web-1', { status: { volumeStatus: [{ name: 'root', hotplugVolume: {} }] } })], gateway: { 'vm.restart': () => startTask('vm.restart', { kind: 'vm', namespace: NAMESPACE, name: 'web-1' }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/restart the VM to apply it/)).toBeVisible()
    await expect(await canvas.findByText('after restart')).toBeVisible()
    await expect(canvas.getByText('hot-plugged')).toBeVisible()
    await ready(canvas, 'Restart now')
    await userEvent.click(button(canvas, 'Restart now'))
    const asked = await dialog('Restart web-1')
    await expect(asked).toHaveTextContent('The guest of virtual-machines/web-1 is shut down')
    await expect(calls('vm.restart')).toEqual([])
    await userEvent.click(within(asked).getByRole('button', { name: 'Restart' }))
    await waitFor(() => expect(calls('vm.restart')).toHaveLength(1))
  },
}

export const MayNotRestart: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { objects: () => [pending('memory was changed'), vmi('web-1')], denied: ['update virtualmachines/restart', 'patch virtualmachines'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('memory was changed')).toBeVisible()
    await expect(await canvas.findByText('Read-only: you may not change this VM.')).toBeVisible()
    await expect(button(canvas, 'Restart now')).toBeDisabled()
  },
}

const typed = (rest: object = {}) => vm('web-1', { spec: { instancetype: { name: 'u1.medium' }, preference: { name: 'debian' }, template: { spec: { domain: { cpu: null, memory: null, resources: null } } }, ...rest } })
const expanded = (guest: string) => ({ spec: { template: { spec: { domain: { cpu: { sockets: 1, cores: 2 }, memory: { guest }, devices: {} } } } } })

/** The answer about the VM as it was comes after the one about the VM as it is. */
export const InstanceType: Story = {
  parameters: {
    app: {
      objects: () => [typed()],
      gateway: { 'vm.expandSpec': (() => (calls('vm.expandSpec').length === 1 ? new Promise((done) => setTimeout(() => done(expanded('4Gi')), 400)) : expanded('16Gi'))) as Answer },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText(/its CPU and memory from instance type u1.medium and device defaults from preference debian/)).toBeVisible()
    await waitFor(() => expect(calls('vm.expandSpec')).toHaveLength(1))
    theCluster().change(APP, { spec: { instancetype: { name: 'u1.large' } } })
    await expect(await canvas.findByText('16.0 GiB')).toBeVisible()
    await new Promise((done) => setTimeout(done, 450))
    await expect(canvas.getByText('16.0 GiB')).toBeVisible()
    await userEvent.click(await row(canvas, 'Memory'))
    await expect(button(canvas, 'Edit')).toBeDisabled()
    theCluster().change(APP, { spec: { instancetype: null, preference: null } })
    await waitFor(() => expect(canvas.queryByText('16.0 GiB')).toBeNull())
  },
}

/** Only a preference, and it cannot be worked out at first. */
export const NotExpanded: Story = {
  parameters: { app: { objects: () => [typed({ instancetype: null })], gateway: { 'vm.expandSpec': ((request) => (calls('vm.expandSpec').length === 1 ? (fail(404, 'NotFound', 'preference "debian" was not found') as any)(request) : expanded('4Gi'))) as Answer } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^Could not load what the instance type/)).toBeVisible()
    await expect(canvas.getByText(/takes device defaults from preference debian/)).toBeVisible()
    await userEvent.click(button(canvas, 'Try again'))
    await expect(await canvas.findByText('4.0 GiB')).toBeVisible()
  },
}

export const OnlyInstanceType: Story = {
  parameters: { app: { objects: () => [typed({ preference: null })], gateway: { 'vm.expandSpec': () => expanded('4Gi') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/from instance type u1.medium\. Values/)).toBeVisible()
  },
}

/** An instance that no VM stands behind. */
export const Standalone: Story = {
  parameters: { app: { objects: () => [vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/its hardware cannot be changed/)).toBeVisible()
    await userEvent.click(await row(canvas, 'Memory'))
    await expect(button(canvas, 'Edit')).toBeDisabled()
    theCluster().delete(INSTANCE)
    await waitFor(() => expect(canvas.queryByText(/its hardware cannot be changed/)).toBeNull())
  },
}
