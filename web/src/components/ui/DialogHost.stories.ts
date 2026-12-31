import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { ask, confirm, run, toast } from '@/services/dialogs'
import { startTask } from '@/test/gateway'
import { realUser } from '../../../.storybook/kit/user.js'
import DialogHost from './DialogHost.vue'

/** The host is on every story's page already, as on every page of the app. */
const meta = {
  title: 'UI/DialogHost',
  component: DialogHost,
  render: () => () => h('main', { class: 'p-4' }, [h('h1', { class: 'sr-only' }, 'A page'), h('label', { class: 'label' }, ['Search', h('input', { id: 'field', class: 'input' })])]),
} satisfies Meta<typeof DialogHost>
export default meta
type Story = StoryObj<typeof meta>

const LONG = 60_000
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const toasts = () => screen.getByRole('status')

export const Nothing: Story = {}

export const EveryKind: Story = {
  async play() {
    toast('success', 'Saved', 'VirtualMachine web-1 updated', undefined, LONG)
    toast('info', 'Start web-1', 'Task started', 'some-task', LONG)
    toast('warning', 'plover is in maintenance', undefined, undefined, LONG)
    toast('error', 'Stop web-1', 'virtualmachines "web-1" is forbidden: User "ada" cannot update it', undefined, LONG)
    await waitFor(() => expect(within(toasts()).getAllByRole('button', { name: 'Dismiss' })).toHaveLength(4))
  },
}

export const LongText: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    toast('error', `Remove ${'a-very-long-machine-name-'.repeat(4)}`, 'admission webhook "validator.example.com" denied the request: '.repeat(6), undefined, LONG)
    const title = await screen.findByText(/^Remove a-very/)
    await waitFor(() => expect(title).toBeVisible())
  },
}

/** It goes by itself, but not from under a pointer. */
export const StaysWhilePointedAt: Story = {
  async play() {
    toast('success', 'Saved', undefined, undefined, 600)
    const saved = await screen.findByText('Saved')
    await userEvent.hover(saved)
    await wait(1000)
    await expect(saved).toBeVisible()
    await userEvent.unhover(saved)
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull(), { timeout: 5000 })
  },
}

/** Nor while a keyboard is in it, even when the pointer has left. Dismissing it puts the focus back. */
export const StaysWhileFocused: Story = {
  async play({ canvas }) {
    const field = canvas.getByLabelText('Search')
    field.focus()
    toast('success', 'Saved', undefined, undefined, 600)
    const saved = await screen.findByText('Saved')
    const button = screen.getByRole('button', { name: 'Dismiss' })
    await userEvent.hover(saved)
    button.focus()
    await userEvent.unhover(saved)
    // Going from one to the next and back is not leaving.
    toast('info', 'Another', undefined, undefined, 60_000)
    await screen.findByText('Another')
    screen.getAllByRole('button', { name: 'Dismiss' })[1].focus()
    button.focus()
    await wait(1000)
    await expect(saved).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull())
    await expect(field).toHaveFocus()
  },
}

/** What a task did is one click away, and focus comes back to where it was. */
export const OpensTheTaskLog: Story = {
  async play({ canvas }) {
    const user = await realUser()
    canvas.getByLabelText('Search').focus()
    await run('Start web-1', async () => startTask('vm.start', { kind: 'vm', namespace: 'virtual-machines', name: 'web-1' }))
    const link = await screen.findByRole('button', { name: 'View task log' })
    // Pointing at it holds it, however long the click takes to arrive.
    await userEvent.hover(link)
    await user.click(link)
    await expect(await screen.findByRole('dialog')).toBeVisible()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'View task log' })).toBeNull())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(canvas.getByLabelText('Search')).toHaveFocus())
  },
}

/** Everything outside an open dialog is inert, so toasts move into it, and out again when it closes. */
export const OverAnOpenDialog: Story = {
  async play() {
    const user = await realUser()
    const answer = confirm({ title: 'Stop web-1', message: 'Unsaved data in the guest is lost.', confirmText: 'Stop web-1', danger: true })
    const dialog = await screen.findByRole('dialog')
    toast('error', 'Copy', 'The browser blocked clipboard access', undefined, LONG)
    toast('info', 'Migration of database', 'Finished', undefined, LONG)
    await waitFor(() => expect(within(dialog).getAllByRole('button', { name: 'Dismiss' })).toHaveLength(2))
    await user.click(within(dialog).getAllByRole('button', { name: 'Dismiss' })[0])
    await waitFor(() => expect(screen.queryByText('Copy')).toBeNull())
    await expect(dialog).toBeVisible()
    await user.keyboard('{Escape}')
    await expect(await answer).toBe(false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.getByText('Migration of database')).toBeVisible())
  },
}

/** One dialog on another: Escape answers the one on top. */
export const Stacked: Story = {
  async play() {
    const user = await realUser()
    const name = ask({ title: 'Add a relay', label: 'Name', confirmText: 'Add' })
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus())
    await user.keyboard('relay-1')
    const sure = confirm({ title: 'Replace relay-1', message: 'There is one of that name.', confirmText: 'Replace', danger: true })
    await expect(await screen.findByRole('dialog', { name: 'Replace relay-1' })).toBeVisible()
    await user.keyboard('{Escape}')
    await expect(await sure).toBe(false)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus())
    await user.keyboard('{Enter}')
    await expect(await name).toBe('relay-1')
  },
}
