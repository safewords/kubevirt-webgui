import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import FormDialog from './FormDialog.vue'

const memory = { key: 'guest', label: 'Guest memory', type: 'text', hint: 'What the guest sees.' }

const meta = {
  title: 'Virtual machine/FormDialog',
  component: FormDialog as never,
  render: dialog(FormDialog),
  args: { title: 'Memory', fields: [memory], initial: { guest: '4Gi' }, submit: fn(async () => {}) },
} satisfies Meta
export default meta
type Story = StoryObj

/** Enter pressed twice while the server is still thinking is one save. */
export const SavesOnce: Story = {
  args: { submit: fn(() => new Promise((resolve) => setTimeout(resolve, 300))) },
  async play({ args }) {
    const user = await realUser()
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus())
    await user.keyboard('{Enter}{Enter}')
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(args.submit).toHaveBeenCalledTimes(1)
  },
}
