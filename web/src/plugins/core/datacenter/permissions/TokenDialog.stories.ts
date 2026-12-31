import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { press, says } from '@/test/fixtures/datacenter'
import { ago, HOUR } from '@/test/fixtures/objects'
import { calls, fail, never } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../../.storybook/kit/user.js'
import TokenDialog from './TokenDialog.vue'

const TOKEN = 'an-invented-token.for-stories-only.that-opens-nothing'
const answer = () => ({ token: TOKEN, expires: ago(-24 * HOUR) })

const meta = {
  title: 'Datacenter/Permissions/TokenDialog',
  component: TokenDialog,
  render: dialog(TokenDialog),
  args: { namespace: 'virtual-machines', name: 'deployer' },
  parameters: { app: { gateway: { 'serviceaccount.token': answer } } },
} satisfies Meta<typeof TokenDialog>
export default meta
type Story = StoryObj<typeof meta>

const token = () => screen.findByLabelText(/^Token \(expires/)

export const Default: Story = {
  async play() {
    await expect(screen.getByText(/The token can do whatever the role bindings of deployer allow/)).toBeVisible()
    const user = await realUser()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledOnce())
    await expect(calls('serviceaccount.token')).toHaveLength(0)
  },
}

/** Shown once: neither Escape nor a click beside the dialog loses it. */
export const Created: Story = {
  async play() {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } })
    await userEvent.selectOptions(screen.getByLabelText('Expires after'), '30 days')
    await press('Create token')
    const field = (await token()) as HTMLTextAreaElement
    await expect(calls('serviceaccount.token')).toEqual([{ namespace: 'virtual-machines', name: 'deployer', expirationSeconds: 30 * 86400 }])
    await expect(field).toHaveValue(TOKEN)
    await waitFor(() => expect(field).toHaveFocus())
    await expect(field.selectionEnd! - field.selectionStart!).toBe(TOKEN.length)
    const user = await realUser()
    await user.keyboard('{Escape}')
    await expect(closed).not.toHaveBeenCalled()
    await expect(field).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await press('Copy')
    await says('Token copied')
    await expect(copied).toEqual([TOKEN])
    await press('Done')
    await waitFor(() => expect(closed).toHaveBeenCalled())
  },
}
/** A browser that keeps the clipboard to itself: the token is selected, to copy by hand. */
export const CopyRefused: Story = {
  async play() {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } })
    const { execCommand } = document
    document.execCommand = () => false
    await press('Create token')
    await token()
    await press('Copy')
    document.execCommand = execCommand
    await expect(screen.queryByText('Token copied')).toBeNull()
  },
}
export const Creating: Story = {
  parameters: { app: { gateway: { 'serviceaccount.token': never } } },
  async play() {
    await press('Create token')
    await expect(await screen.findByRole('button', { name: 'Creating…' })).toBeDisabled()
    await expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'serviceaccount.token': fail(403, 'Forbidden', 'serviceaccounts "deployer" is forbidden: cannot create resource "serviceaccounts/token"') } } },
  async play() {
    await press('Create token')
    await expect(await screen.findByText(/is forbidden/)).toBeVisible()
    await expect(screen.getByRole('button', { name: 'Create token' })).toBeEnabled()
  },
}
export const Cancelled: Story = {
  async play() {
    await press('Cancel')
    await waitFor(() => expect(closed).toHaveBeenCalledOnce())
  },
}
export const Phone: Story = {
  args: { name: 'the-deployer-of-machine-images-for-every-team-in-the-company' },
  globals: { viewport: { value: 'phone320' } },
  async play() {
    await press('Create token')
    await token()
  },
}
