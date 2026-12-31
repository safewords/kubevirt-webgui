import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { defineComponent, h } from 'vue'
import { expect, screen, waitFor } from 'storybook/test'
import { faKey } from '@fortawesome/free-solid-svg-icons'
import { closed, dialog } from '@/test/story'
import { confirm, openDialog } from '@/services/dialogs'
import { realUser } from '../../../.storybook/kit/user.js'
import Modal from './Modal.vue'

/** What the stories put in the dialog; the rest of `args` is the modal's own. */
type Args = InstanceType<typeof Modal>['$props'] & { body?: string; fields?: string[]; footer?: boolean; extra?: boolean }

const Example = defineComponent({
  props: ['body', 'fields', 'footer', 'extra', 'modal'],
  emits: ['close'],
  setup(props, { emit }) {
    return () =>
      h(Modal, { ...props.modal, onClose: () => emit('close') }, {
        default: () => [
          props.body ? h('p', props.body) : null,
          ...(props.fields ?? []).map((label: string) => h('label', { class: 'label' }, [label, h('input', { class: 'input' })])),
        ],
        ...(props.extra ? { 'header-extra': () => h('button', { type: 'button', class: 'btn btn-sm' }, 'Help') } : {}),
        ...(props.footer
          ? { footer: () => [h('button', { type: 'button', class: 'btn', onClick: () => emit('close') }, 'Cancel'), h('button', { type: 'button', class: 'btn btn-primary', onClick: () => emit('close', 'saved') }, 'Save')] }
          : {}),
      })
  },
})

const meta = {
  title: 'UI/Modal',
  component: Modal,
  render: ({ body, fields, footer, extra, ...modal }) => dialog(Example)({ body, fields, footer, extra, modal }),
  args: { title: 'New access key', icon: faKey, fields: ['Name', 'Owner'], footer: true },
} satisfies Meta<Args>
export default meta
type Story = StoryObj<Args>

const opener = () => document.getElementById('opener')
const page = () => screen.getByRole('dialog')

/** It starts on the first thing it asks for, keeps Tab inside, and gives the focus back. */
export const Form: Story = {
  async play() {
    const user = await realUser()
    await expect(await screen.findByRole('dialog', { name: 'New access key' })).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.keyboard('render-farm')
    for (let i = 0; i < 6; i++) {
      await user.keyboard('{Tab}')
      await expect(opener()).not.toHaveFocus()
    }
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith('saved'))
    await expect(opener()).toHaveFocus()
  },
}

/** Nothing to fill in: it starts on the first button at the bottom. */
export const TextOnly: Story = {
  args: { fields: [], body: 'The key works at once.', icon: undefined },
  async play() {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())
  },
}

export const ClosedWithTheX: Story = {
  args: { fields: [], body: 'The key works at once.', footer: false, extra: true },
  async play() {
    const user = await realUser()
    await expect(await screen.findByRole('button', { name: 'Help' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await expect(opener()).toHaveFocus()
  },
}

/** A click beside the card does not throw away what was typed. Escape and Cancel still do. */
export const ClickedBesideWhenFilledIn: Story = {
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.keyboard('render-farm')
    await user.click(page(), { position: { x: 5, y: 5 } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(closed).not.toHaveBeenCalled()
    await expect(screen.getByLabelText('Name')).toHaveValue('render-farm')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** Double-clicking the button that opens it does not close it again. */
export const OpenedWithADoubleClick: Story = {
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    closed.mockClear()
    await user.dblClick(opener()!)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(page()).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}

/** A click beside the card closes it. */
export const ClickedBeside: Story = {
  async play() {
    const user = await realUser()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveFocus())
    await user.click(page(), { position: { x: 5, y: 5 } })
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** While something must not be interrupted there is no X, and Escape does nothing however often it is pressed. */
export const NotClosable: Story = {
  args: { closable: false, footer: false, fields: [], body: 'Moving the disks. This takes a minute.' },
  async play() {
    const user = await realUser()
    await expect(await screen.findByRole('dialog', { name: 'New access key' })).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    for (let i = 0; i < 4; i++) await user.keyboard('{Escape}')
    await user.click(page(), { position: { x: 5, y: 5 } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    ;(page() as HTMLDialogElement).close()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(page()).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}

/** The browser may close it by itself. The parent hears of it as of any other way. */
export const ClosedByTheBrowser: Story = {
  async play() {
    ;(await screen.findByRole<HTMLDialogElement>('dialog')).close()
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await expect(opener()).toHaveFocus()
  },
}

/** An editor or a console: most of the window. */
export const Large: Story = { args: { large: true, body: 'Room for an editor.', fields: [] } }

/** The whole title is there to read, and long text scrolls by keyboard. */
export const LongTitleAndText: Story = {
  args: {
    title: `Access key ${'a-very-long-machine-name-'.repeat(5)}`,
    body: 'What this key may do, in more words than fit on one screen. '.repeat(120),
    fields: [],
  },
  async play() {
    const user = await realUser()
    const text = document.querySelector('[data-modal-body]')!
    await waitFor(() => expect(text).toHaveAttribute('tabindex', '0'))
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    await waitFor(() => expect(text).toHaveFocus())
    await user.keyboard('{End}')
    await waitFor(() => expect(text.scrollTop).toBeGreaterThan(0))
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }

/** Escape closes the dialog on top, and only that one; each gives the focus back to what opened it. */
export const Stacked: Story = {
  render: () =>
    defineComponent({
      setup: () => () =>
        h('main', [h('h1', { class: 'sr-only' }, 'A page'), h('button', { id: 'opener', class: 'btn', onClick: async () => closed(await openDialog(Outer)) }, 'Open the first')]),
    }),
  async play({ canvas }) {
    const user = await realUser()
    closed.mockClear()
    await user.click(canvas.getByRole('button', { name: 'Open the first' }))
    const second = await screen.findByRole('button', { name: 'Open the second' })
    await user.click(second)
    await expect(await screen.findByRole('dialog', { name: 'Delete the key' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete the key' })).toBeNull())
    await expect(screen.getByRole('dialog', { name: 'Keys' })).toBeVisible()
    await expect(second).toHaveFocus()
    await expect(closed).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(opener()).toHaveFocus()
  },
}
const Outer = defineComponent({
  emits: ['close'],
  setup: (_, { emit }) => () =>
    h(Modal, { title: 'Keys', onClose: () => emit('close') }, () => h('button', { type: 'button', class: 'btn', onClick: () => confirm({ title: 'Delete the key', message: 'It stops working at once.', confirmText: 'Delete the key', danger: true }) }, 'Open the second')),
})

/** Choosing a file and then thinking better of it cancels the file dialog, not this one. */
export const FileInputCancelled: Story = {
  render: () =>
    dialog(
      defineComponent({
        emits: ['close'],
        setup: (_, { emit }) => () => h(Modal, { title: 'Upload', onClose: () => emit('close') }, () => h('label', { class: 'label' }, ['File', h('input', { type: 'file' })])),
      }),
    )({}),
  async play() {
    const file = await screen.findByLabelText('File')
    file.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(closed).not.toHaveBeenCalled()
    await expect(page()).toBeVisible()
  },
}
