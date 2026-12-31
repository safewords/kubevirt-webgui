import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, reactive } from 'vue'
import { expect, screen, waitFor } from 'storybook/test'
import { dialog } from '@/test/story'
import Modal from '@/components/ui/Modal.vue'
import { realUser } from '../../../.storybook/kit/user.js'
import YamlEditor from './YamlEditor.vue'

const text = `apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata:
  name: web-1 # the public site
  labels:
    "tags.kubevirt-webgui/production": ""
spec:
  running: true
  replicas: 2
`
const state = reactive({ text, readonly: false })
const shown = (args: object) => h(YamlEditor, { label: 'VirtualMachine web-1 as YAML', ...args, modelValue: state.text, readonly: state.readonly, 'onUpdate:modelValue': (value: string) => (state.text = value) })

const meta = {
  title: 'Common/YamlEditor',
  component: YamlEditor,
  args: { modelValue: text, label: 'VirtualMachine web-1 as YAML', readonly: false },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'web-1'), h('button', { class: 'btn' }, 'Before'), h('div', { class: 'h-72' }, shown(args)), h('button', { class: 'btn' }, 'After')]),
  beforeEach({ args }) {
    Object.assign(state, { text: args.modelValue, readonly: args.readonly })
  },
} satisfies Meta<typeof YamlEditor>
export default meta
type Story = StoryObj<typeof meta>

const editor = () => screen.getByRole('textbox', { name: 'VirtualMachine web-1 as YAML' })
/** Select from the start of the document to the end. */
const selectAll = () => document.execCommand('selectAll')

/** Tab indents; Escape and then Tab leaves, which it says below the editor. */
export const Editable: Story = {
  args: { modelValue: 'spec:\nname: a' },
  async play({ canvas }) {
    const user = await realUser()
    await expect(editor()).toHaveAccessibleDescription(/press Escape, then Tab/)
    canvas.getByRole('button', { name: 'Before' }).focus()
    await user.keyboard('{Tab}')
    await expect(editor()).toHaveFocus()
    await user.keyboard('{Tab}')
    await waitFor(() => expect(state.text).toBe('  spec:\nname: a'))
    selectAll()
    await user.keyboard('{Tab}')
    await waitFor(() => expect(state.text).toBe('    spec:\n  name: a'))
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    await waitFor(() => expect(state.text).toBe('  spec:\nname: a'))
    await user.keyboard('{Escape}{Tab}')
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus()
    // Back inside, Tab indents again; and so it does when typing goes on after Escape.
    editor().focus()
    await user.keyboard('{Escape}{ArrowDown}{Tab}')
    await expect(editor()).toHaveFocus()
  },
}

/** Nothing to indent, so Tab simply goes on. */
export const ReadOnly: Story = {
  args: { readonly: true },
  async play({ canvas }) {
    const user = await realUser()
    await expect(canvas.queryByText(/Tab indents/)).toBeNull()
    canvas.getByRole('button', { name: 'Before' }).focus()
    await user.keyboard('{Tab}')
    await expect(editor()).toHaveFocus()
    await user.keyboard('x{Tab}')
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus()
    await expect(state.text).toBe(text)
    state.readonly = false
    await waitFor(() => expect(canvas.getByText(/Tab indents/)).toBeVisible())
  },
}

/** Longer and wider than its box, and scrolled by keyboard. */
export const Long: Story = {
  args: { readonly: true, modelValue: Array.from({ length: 300 }, (_, i) => `key-${i}: ${'a-very-long-value-'.repeat(12)}`).join('\n') },
  async play({ canvasElement }) {
    const user = await realUser()
    const scroller = canvasElement.querySelector('.cm-scroller')!
    editor().focus()
    await user.keyboard('{PageDown}{PageDown}')
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
    // A change on the server further down leaves the reader where they are.
    const { scrollTop } = scroller
    state.text += '\nlast: changed'
    await new Promise((resolve) => setTimeout(resolve, 100))
    await expect(Math.abs(scroller.scrollTop - scrollTop)).toBeLessThan(5)
  },
}

/** New text from outside is shown, and undo does not bring the old back. */
export const ChangedFromOutside: Story = {
  args: { modelValue: 'a: 1\nb: 2' },
  async play() {
    const user = await realUser()
    editor().focus()
    state.text = 'a: 1\r\nb: 3\r\nc: 4'
    await waitFor(() => expect(editor()).toHaveTextContent('a: 1b: 3c: 4'))
    await user.keyboard('{ControlOrMeta>}z{/ControlOrMeta}')
    await expect(editor()).toHaveTextContent('a: 1b: 3c: 4')
    state.text = 'b: 3'
    await waitFor(() => expect(editor()).toHaveTextContent('b: 3'))
  },
}

/** Escape in the editor is the editor's; a second one closes the dialog. */
export const InADialog: Story = {
  render: (args) => dialog({ emits: ['close'], setup: (_, { emit }) => () => h(Modal, { title: 'Affinity', onClose: () => emit('close') }, () => h('div', { class: 'h-60' }, shown(args))) })({}),
  async play() {
    const user = await realUser()
    await waitFor(() => expect(editor()).toBeVisible())
    editor().focus()
    await user.keyboard('{Escape}')
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(screen.getByRole('dialog', { name: 'Affinity' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}

/** Its colours follow the theme while it is open. */
export const Dark: Story = {
  beforeEach({ args }) {
    Object.assign(state, { text: args.modelValue, readonly: args.readonly })
    document.documentElement.classList.add('dark')
    return () => document.documentElement.classList.remove('dark')
  },
  play: ({ canvasElement }) => expect(getComputedStyle(canvasElement.querySelector('.cm-line span')!).color).not.toBe('rgb(0, 0, 204)'),
}

export const ThemeSwitched: Story = {
  async play({ canvasElement }) {
    const colour = () => getComputedStyle(canvasElement.querySelector('.cm-line span')!).color
    const { classList } = document.documentElement
    const light = colour()
    classList.add('dark')
    await waitFor(() => expect(colour()).not.toBe(light))
    classList.remove('dark')
    await waitFor(() => expect(colour()).toBe(light))
  },
}

export const Empty: Story = { args: { modelValue: '' } }
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
