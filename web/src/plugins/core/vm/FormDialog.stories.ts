import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { closedAgain, twice } from '@/test/fixtures/machines'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import FormDialog, { type FormField } from './FormDialog.vue'
import { validSize } from './spec'

/** What the server says the settings are. A story changes it as somebody else would. */
let server: Record<string, any>
let answer: () => void

const fields: FormField[] = [
  { key: 'guest', label: 'Guest memory', type: 'text', hint: 'What the guest sees.', validate: validSize },
  { key: 'pages', label: 'Hugepages', type: 'select', options: [{ value: '', label: 'None' }, { value: '2Mi', label: '2 MiB' }] },
  { key: 'model', label: 'Type', type: 'text', suggestions: ['host-model', 'EPYC'] },
  { key: 'seconds', label: 'Grace period', type: 'number', min: 0, placeholder: '180 (default)' },
  { key: 'overhead', label: 'Do not reserve memory for overhead', type: 'checkbox', hint: 'Packs more guests.' },
  { key: 'isolate', label: 'Isolate the emulator', type: 'checkbox', visible: (v) => v.overhead },
  { key: 'notes', label: 'Notes', type: 'textarea' },
]

const meta = {
  title: 'Virtual machine/FormDialog',
  component: FormDialog as never,
  render: dialog(FormDialog),
  args: { title: 'Memory', fields, current: () => ({ ...server }), submit: fn(async () => {}) },
  beforeEach() {
    server = { guest: '4Gi', pages: '', model: '', seconds: '', overhead: false, isolate: false, notes: '' }
  },
} satisfies Meta
export default meta
type Story = StoryObj<{ submit: () => Promise<unknown> } & Record<string, unknown>>

export const EveryKindOfField: Story = {
  args: { description: 'What the scheduler reserves on the node.', warning: 'An installed guest may not boot after this.' },
  async play({ args }) {
    const guest = screen.getByLabelText('Guest memory')
    await expect(screen.getByText('What the guest sees.')).toBeVisible()
    await expect(screen.queryByLabelText('Isolate the emulator')).not.toBeInTheDocument()
    await userEvent.clear(guest)
    await userEvent.type(guest, '8Gi')
    await userEvent.selectOptions(screen.getByLabelText('Hugepages'), '2 MiB')
    await userEvent.type(screen.getByLabelText('Type'), 'EPYC')
    await userEvent.type(screen.getByLabelText('Grace period'), '45')
    await userEvent.click(screen.getByRole('checkbox', { name: /overhead/ }))
    await userEvent.click(screen.getByLabelText('Isolate the emulator'))
    await userEvent.type(screen.getByLabelText('Notes'), 'Two lines{Enter}of text')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const saved = { guest: '8Gi', pages: '2Mi', model: 'EPYC', seconds: 45, overhead: true, isolate: true, notes: 'Two lines\nof text' }
    await waitFor(() => expect(closed).toHaveBeenCalledWith(saved))
    await expect(args.submit).toHaveBeenCalledWith(saved)
  },
}

/** Save pressed again while the server is still thinking is one save. */
export const SavesOnce: Story = {
  args: { submit: fn(() => new Promise<void>((resolve) => (answer = resolve))) },
  async play({ args }) {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Guest memory')).toHaveFocus())
    twice(screen.getByRole('button', { name: 'Save' }))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled())
    await expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.keyboard('{Escape}')
    await expect(closed).not.toHaveBeenCalled()
    answer()
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(args.submit).toHaveBeenCalledTimes(1)
  },
}

/** Nothing is sent, and the cursor goes to what is wrong. */
export const NotValid: Story = {
  async play({ args }) {
    const user = await realUser()
    const guest = screen.getByLabelText('Guest memory')
    await user.fill(guest, '4')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(guest).toHaveFocus())
    await expect(guest).toBeInvalid()
    await expect(screen.getByText('That is 4 bytes. Add a unit, e.g. 4Gi')).toBeVisible()
    await expect(args.submit).not.toHaveBeenCalled()
    await user.fill(guest, '4Gi')
    await expect(screen.getByText('What the guest sees.')).toBeVisible()
  },
}

/** The server's reason stands in the dialog, which is ready for another try. */
export const Refused: Story = {
  args: {
    submit: fn(async () => {
      throw new Error('admission webhook denied the request: memory must be a multiple of the page size')
    }),
  },
  async play({ args }) {
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByRole('alert')).toHaveTextContent(/multiple of the page size/)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(args.submit).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** Only the fields changed here are saved over what the others have become. */
export const KeepsSomebodyElsesChange: Story = {
  async play({ args }) {
    await userEvent.selectOptions(screen.getByLabelText('Hugepages'), '2 MiB')
    server = { ...server, guest: '16Gi' }
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(args.submit).toHaveBeenCalledWith(expect.objectContaining({ guest: '16Gi', pages: '2Mi' })))
  },
}

/** Two people changed the same field: the second is told, and decides. */
export const SameFieldChangedTwice: Story = {
  async play({ args }) {
    const guest = screen.getByLabelText('Guest memory')
    await userEvent.clear(guest)
    await userEvent.type(guest, '8Gi')
    await userEvent.selectOptions(screen.getByLabelText('Hugepages'), '2 MiB')
    await userEvent.type(screen.getByLabelText('Notes'), 'Mine')
    await userEvent.type(screen.getByLabelText('Type'), 'EPYC')
    server = { ...server, guest: '16Gi', model: 'EPYC' }
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByRole('alert')).toHaveTextContent('Guest memory is now “16Gi”.')
    await expect(args.submit).not.toHaveBeenCalled()
    server = { ...server, pages: '1Gi', notes: 'Theirs' }
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByText(/Hugepages is now “1Gi”. Notes is now “Theirs”./)).toBeVisible()
    server = { ...server, pages: '', notes: '' }
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByText(/Hugepages is now None. Notes is now empty./)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(args.submit).toHaveBeenCalledWith(expect.objectContaining({ guest: '8Gi', pages: '2Mi', notes: 'Mine' })))
  },
}

export const OnASmallPhone: Story = {
  globals: { viewport: { value: 'phone320' } },
  args: { title: `Edit Hard Disk ${'a-long-disk-name-'.repeat(5)}`, description: `${'a-long-claim-name-'.repeat(6)} is 40.0 GiB.` },
}

export const Closed: Story = { play: closedAgain }
