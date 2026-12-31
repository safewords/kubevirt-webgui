import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../.storybook/kit/user.js'
import ConfirmDialog from './ConfirmDialog.vue'

const meta = {
  title: 'UI/ConfirmDialog',
  component: ConfirmDialog,
  render: dialog(ConfirmDialog),
  args: { title: 'Stop web-1', message: 'Stop virtual-machines/web-1 now? Unsaved data in the guest is lost.', confirmText: 'Stop', danger: true },
} satisfies Meta<typeof ConfirmDialog>
export default meta
type Story = StoryObj<typeof meta>

const opener = () => document.getElementById('opener')

/** Enter pressed out of habit lands on Cancel, and Escape gives focus back. */
export const Destructive: Story = {
  async play() {
    const user = await realUser()
    await expect(screen.getByRole('dialog', { name: 'Stop web-1' })).toBeVisible()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await expect(opener()).toHaveFocus()
  },
}

export const Harmless: Story = {
  args: { title: 'Migrate', message: 'Move virtual-machines/web-1 to another node?', confirmText: undefined, danger: false },
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith({ options: {} }))
  },
}

/** Destroying something for good asks for its name, and for what goes with it. */
export const TypeTheName: Story = {
  args: {
    title: 'Destroy database',
    message: 'This deletes the virtual machine virtual-machines/database.',
    confirmText: 'Remove',
    typeToConfirm: 'database',
    options: [
      { key: 'disks', label: 'Also destroy its disks', default: true, hint: 'Unreferenced disks are otherwise kept.' },
      { key: 'force', label: 'Do not wait for the guest' },
    ],
  },
  async play() {
    const user = await realUser()
    const field = screen.getByLabelText('Type database to confirm')
    await waitFor(() => expect(field).toHaveFocus())
    await expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
    await user.keyboard('data{Enter}')
    await expect(closed).not.toHaveBeenCalled()
    await user.keyboard('base')
    await user.click(screen.getByRole('checkbox', { name: /Also destroy/ }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith({ options: { disks: false, force: false } }))
  },
}

export const LongName: Story = {
  async play() {
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
  args: { title: `Remove ${'a-very-long-machine-name-'.repeat(4)}`, message: `Remove ${'a-very-long-machine-name-'.repeat(6)}?` },
}
