import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../.storybook/kit/user.js'
import PromptDialog from './PromptDialog.vue'

const meta = {
  title: 'UI/PromptDialog',
  component: PromptDialog,
  render: dialog(PromptDialog),
  args: { title: 'Add a relay', label: 'Name', hint: 'Lower case letters, digits and dashes.', confirmText: 'Add' },
} satisfies Meta<typeof PromptDialog>
export default meta
type Story = StoryObj<typeof meta>

export const OneLine: Story = {
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(closed).not.toHaveBeenCalled()
    await user.keyboard('relay{Enter}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith('relay'))
  },
}

/** Blank is no name, and Enter that ends a word in an input method does not send it half typed. */
export const NotYet: Story = {
  args: { value: '  ' },
  async play() {
    const user = await realUser()
    const name = await screen.findByLabelText('Name')
    await waitFor(() => expect(name).toHaveFocus())
    await expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    await user.keyboard('{Enter}')
    await user.type(name, 'リレー')
    name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
    await expect(closed).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Escaped: Story = {
  args: { value: 'relay' },
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Phone: Story = { args: { multiline: true }, globals: { viewport: { value: 'phone320' } } }

export const SeveralLines: Story = {
  args: { title: 'Paste into the console', label: 'Text to type', hint: undefined, confirmText: 'Type it', value: 'uname -a', multiline: true },
  async play() {
    const user = await realUser()
    await user.click(screen.getByRole('button', { name: 'Type it' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith('uname -a'))
  },
}
