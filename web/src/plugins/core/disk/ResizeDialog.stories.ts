import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { realUser } from '../../../../.storybook/kit/user.js'
import { closed, dialog } from '@/test/story'
import { calls, fail, never } from '@/test/gateway'
import { NAMESPACE, pvc, storageClass, usualObjects } from '@/test/fixtures/objects'
import ResizeDialog from './ResizeDialog.vue'

const meta = {
  title: 'Disk/ResizeDialog',
  component: ResizeDialog,
  render: dialog(ResizeDialog),
  args: { pvc: pvc('web-1-root') },
} satisfies Meta<typeof ResizeDialog>
export default meta
type Story = StoryObj<typeof meta>

const box = () => within(screen.getByRole('dialog', { name: /^Resize disk/ }))
const field = (label: string) => box().getByLabelText<HTMLInputElement>(label)
const resize = () => box().getByRole('button', { name: 'Resize disk' })

/** By an amount, or to a size. It only grows. */
export const Default: Story = {
  async play() {
    await expect(await box().findByText(/Used by web-1/)).toBeVisible()
    await expect(field('Size increment')).toHaveAccessibleDescription('New size: 50.0 GiB')
    await userEvent.clear(field('Size increment'))
    await expect(field('Size increment')).toHaveAccessibleDescription(/A disk can only grow/)
    await expect(resize()).toBeDisabled()
    await userEvent.type(field('Size increment'), '-5')
    await expect(resize()).toBeDisabled()
    await userEvent.selectOptions(field('How to resize'), 'New size')
    await userEvent.clear(field('New size'))
    await userEvent.type(field('New size'), '1')
    await expect(field('New size')).toBeInvalid()
    await userEvent.selectOptions(field('Unit'), 'TiB')
    resize().click()
    resize().click()
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('resource.patch')).toEqual([expect.objectContaining({ resource: 'persistentvolumeclaims', namespace: NAMESPACE, name: 'web-1-root', patch: { spec: { resources: { requests: { storage: '1024Gi' } } } } })])
  },
}
export const NotExpandable: Story = {
  args: { pvc: pvc('spare', { spec: { storageClassName: 'fixed' } }) },
  parameters: { app: { objects: () => [...usualObjects(), storageClass('fixed', { allowVolumeExpansion: false })] } },
  async play() {
    await expect(await box().findByText('Cannot be resized')).toBeVisible()
    await expect(resize()).toBeDisabled()
  },
}
export const ClusterDefaultClass: Story = {
  args: { pvc: pvc('spare', { spec: { storageClassName: null } }) },
  play: async () => expect(box().getByText('default')).toBeVisible(),
}
/** Not knowing whether it can grow is no reason to refuse: the server decides. */
export const ClassForbidden: Story = {
  parameters: { app: { denied: ['get storageclasses'] } },
  async play() {
    await expect(await box().findByText(/Could not read the storage class/)).toBeVisible()
    await expect(resize()).toBeEnabled()
  },
}
export const NoPermission: Story = {
  parameters: { app: { denied: ['patch persistentvolumeclaims'] } },
  async play() {
    await userEvent.click(resize())
    await expect(await box().findByText(/cannot patch resource "persistentvolumeclaims"/)).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}
export const Resizing: Story = {
  parameters: { app: { gateway: { 'resource.patch': never } } },
  async play() {
    await userEvent.click(resize())
    await expect(resize()).toBeDisabled()
    await expect(box().getByRole('button', { name: 'Cancel' })).toBeDisabled()
  },
}
export const LoadingTheClass: Story = { parameters: { app: { gateway: { 'resource.get': never } } } }
export const Failed: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(422, 'Invalid', 'exceeded quota: storage, requested: 10Gi, used: 495Gi, limited: 500Gi') } } },
  async play() {
    await userEvent.click(resize())
    await expect(await box().findByText(/exceeded quota/)).toBeVisible()
  },
}
export const ClosedWithEscape: Story = {
  async play() {
    await (await realUser()).keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
export const Cancelled: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    await userEvent.click(box().getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
