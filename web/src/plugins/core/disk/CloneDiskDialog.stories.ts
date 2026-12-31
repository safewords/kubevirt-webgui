import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { realUser } from '../../../../.storybook/kit/user.js'
import { closed, dialog } from '@/test/story'
import { calls, fail, never } from '@/test/gateway'
import { NAMESPACE, pvc, vm, usualObjects } from '@/test/fixtures/objects'
import CloneDiskDialog from './CloneDiskDialog.vue'

const root = (extra: object = {}) => pvc('web-1-root', extra)
const meta = {
  title: 'Disk/CloneDiskDialog',
  component: CloneDiskDialog,
  render: dialog(CloneDiskDialog),
  args: { pvc: pvc('build-runner-root') },
} satisfies Meta<typeof CloneDiskDialog>
export default meta
type Story = StoryObj<typeof meta>

const box = () => within(screen.getByRole('dialog', { name: /^Clone disk/ }))
const field = (label: string | RegExp) => box().getByLabelText<HTMLInputElement>(label)
const clone = () => box().getByRole('button', { name: 'Clone' })

export const Default: Story = {
  async play() {
    await expect(field('New disk name').value).toMatch(/^build-runner-root-clone-[a-z0-9]{4}$/)
    await userEvent.clear(field('New disk name'))
    await expect(field('New disk name')).toHaveAccessibleDescription(/Lowercase letters/)
    await userEvent.type(field('New disk name'), 'web-1-root')
    await waitFor(() => expect(field('New disk name')).toHaveAccessibleDescription(`A disk named web-1-root already exists in ${NAMESPACE}.`))
    await userEvent.selectOptions(field('Namespace'), 'lab')
    await expect(field('New disk name')).toBeValid()
    clone().click()
    clone().click()
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('datavolume.create')).toHaveLength(1)
    await expect(calls('datavolume.create')[0].body).toEqual({
      apiVersion: 'cdi.kubevirt.io/v1beta1',
      kind: 'DataVolume',
      metadata: { name: 'web-1-root', namespace: 'lab', annotations: { 'kubevirt-webgui/cloned-from': `${NAMESPACE}/build-runner-root` } },
      spec: { source: { pvc: { namespace: NAMESPACE, name: 'build-runner-root' } }, storage: { resources: { requests: { storage: '40Gi' } }, storageClassName: 'fast', volumeMode: 'Block' } },
    })
    await expect(await screen.findByRole('dialog', { name: /^Task viewer/ })).toBeVisible()
  },
}
/** On another storage class the volume mode is that class's business. */
export const AnotherClassAndSize: Story = {
  async play() {
    await waitFor(() => expect(within(field('Storage class')).getAllByRole('option')).toHaveLength(3))
    await userEvent.selectOptions(field('Storage class'), 'archive')
    const size = field(/^Size/)
    await userEvent.clear(size)
    await expect(size).toHaveAccessibleDescription(/at least as large as the source \(40.0 GiB\)/)
    await expect(clone()).toBeDisabled()
    await userEvent.type(size, '1')
    await userEvent.selectOptions(field('Unit'), 'TiB')
    await userEvent.click(clone())
    await waitFor(() => expect(calls('datavolume.create')[0].body.spec.storage).toEqual({ resources: { requests: { storage: '1024Gi' } }, storageClassName: 'archive' }))
  },
}
export const ClusterDefaultClass: Story = {
  args: { pvc: pvc('spare', { spec: { storageClassName: null, volumeMode: null, resources: { requests: { storage: '100Mi' } } }, status: { capacity: null } }) },
  async play() {
    await expect(field('Storage class')).toHaveValue('')
    await expect(field(/^Size/)).toHaveValue(1)
    await userEvent.click(clone())
    await waitFor(() => expect(calls('datavolume.create')[0].body.spec.storage).toEqual({ resources: { requests: { storage: '1Gi' } } }))
  },
}
/** A name too long for an ending is cut at the start's end: two clones never get the same name. */
export const LongName: Story = {
  args: { pvc: pvc('a'.repeat(63), { status: { capacity: { storage: '0' } }, spec: { resources: { requests: { storage: '0' } } } }) },
  globals: { viewport: { value: 'phone320' } },
  play: async () => {
    await expect(field('New disk name').value).toMatch(/^a{52}-clone-[a-z0-9]{4}$/)
    await expect(field(/^Size/)).toHaveValue(1)
    await userEvent.clear(field(/^Size/))
    await expect(clone()).toBeDisabled()
  },
}
export const RunningVm: Story = {
  args: { pvc: root() },
  play: async () => expect(await box().findByText(/^web-1 is running and writing to this disk/)).toBeVisible(),
}
export const RunningVms: Story = {
  args: { pvc: root() },
  parameters: { app: { objects: () => usualObjects().concat(vm('database', { spec: { template: { spec: { volumes: [{ name: 'shared', persistentVolumeClaim: { claimName: 'web-1-root' } }] } } } })).filter((o, i, all) => all.findLastIndex((x) => x.metadata.uid === o.metadata.uid) === i) } },
  play: async () => expect(await box().findByText(/are running and writing to this disk/)).toBeVisible(),
}
export const NoPermission: Story = {
  parameters: { app: { gateway: { 'datavolume.create': fail(403, 'Forbidden', 'you may not create DataVolumes here') } } },
  async play() {
    await userEvent.click(clone())
    await expect(await box().findByText('you may not create DataVolumes here')).toBeVisible()
    await expect(clone()).toBeEnabled()
  },
}
export const Cloning: Story = {
  parameters: { app: { gateway: { 'datavolume.create': never } } },
  async play() {
    await userEvent.click(clone())
    await expect(clone()).toBeDisabled()
    await expect(box().getByRole('button', { name: 'Cancel' })).toBeDisabled()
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
    await userEvent.click(box().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
