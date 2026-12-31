import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { closedAgain } from '@/test/fixtures/machines'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import YamlDialog from './YamlDialog.vue'

let server: unknown

const meta = {
  title: 'Virtual machine/YamlDialog',
  component: YamlDialog as never,
  render: dialog(YamlDialog),
  args: {
    title: 'Tolerations',
    description: 'A list of tolerations, as in a pod spec, to run on tainted nodes.',
    current: () => server,
    check: (value: unknown) => (Array.isArray(value) ? null : 'Write a list: every toleration starts with a dash'),
    submit: fn(async () => {}),
  },
  beforeEach() {
    server = [{ key: 'dedicated', operator: 'Exists' }]
  },
} satisfies Meta
export default meta
type Story = StoryObj<{ submit: () => Promise<unknown> } & Record<string, unknown>>

const editor = () => document.querySelector<HTMLElement>('.cm-content')!
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save' }))
async function write(text: string) {
  const user = await realUser()
  await user.click(editor())
  await user.keyboard('{ControlOrMeta>}a{/ControlOrMeta}{Backspace}')
  if (text) await user.keyboard(text)
}

export const Tolerations: Story = {
  async play({ args }) {
    await waitFor(() => expect(editor()).toHaveTextContent('- key: dedicated operator: Exists'))
    await write('- key: gpu')
    await save()
    await waitFor(() => expect(args.submit).toHaveBeenCalledWith([{ key: 'gpu' }]))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
  },
}

/** An empty document takes the field away. */
export const Emptied: Story = {
  async play({ args }) {
    await write('')
    await save()
    await waitFor(() => expect(args.submit).toHaveBeenCalledWith(null))
  },
}

export const WrongShape: Story = {
  async play({ args }) {
    await write('key: gpu')
    await save()
    await expect(await screen.findByRole('alert')).toHaveTextContent('Write a list')
    await expect(args.submit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Refused: Story = {
  args: {
    submit: fn(async () => {
      throw new Error('admission webhook denied the request: operator must be Exists when value is empty')
    }),
  },
  async play() {
    await save()
    await expect(await screen.findByRole('alert')).toHaveTextContent(/operator must be Exists/)
    await expect(closed).not.toHaveBeenCalled()
  },
}

export const Saving: Story = {
  args: { submit: fn(() => new Promise<void>(() => {})) },
  async play() {
    await save()
    await expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
    await expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  },
}

/** What somebody else wrote is shown before it is replaced. */
export const ChangedMeanwhile: Story = {
  async play({ args }) {
    server = [{ key: 'theirs' }]
    await save()
    await expect(await screen.findByRole('alert')).toHaveTextContent('- key: theirs')
    await expect(args.submit).not.toHaveBeenCalled()
    server = null
    await save()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('empty'))
    await save()
    await waitFor(() => expect(args.submit).toHaveBeenCalledWith([{ key: 'dedicated', operator: 'Exists' }]))
  },
}

export const OnASmallPhone: Story = { globals: { viewport: { value: 'phone320' } } }

export const Closed: Story = { play: closedAgain }
