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

export const SeveralLines: Story = {
  args: { title: 'Paste into the console', label: 'Text to type', hint: undefined, confirmText: 'Type it', value: 'uname -a', multiline: true },
  async play() {
    const user = await realUser()
    await user.click(screen.getByRole('button', { name: 'Type it' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith('uname -a'))
  },
}
