import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, ref } from 'vue'
import { expect, fn, userEvent, waitFor } from 'storybook/test'
import { realUser } from '../../../.storybook/kit/user.js'
import ConsoleFrame from './ConsoleFrame.vue'

const note = ref('')
const keys = fn()
const meta = {
  title: 'Console/ConsoleFrame',
  component: ConsoleFrame,
  args: { kind: 'serial', tool: 'xterm.js serial', namespace: 'virtual-machines', name: 'web-1', status: 'connected', standalone: false, onConnect: fn() },
  render: (args) => () =>
    h('main', { class: 'h-80' }, [
      h('h1', { class: 'sr-only' }, 'web-1'),
      h(ConsoleFrame, { ...args, note: note.value, 'onUpdate:note': (value: string) => (note.value = value) }, () => h('textarea', { 'aria-label': 'Guest', class: 'input', onKeydown: (event: KeyboardEvent) => (keys(event.key), event.preventDefault()) })),
    ]),
  beforeEach: () => {
    note.value = ''
    keys.mockClear()
  },
} satisfies Meta<typeof ConsoleFrame>
export default meta
type Story = StoryObj<typeof meta>

export const Connected: Story = {
  async play({ canvas, args }) {
    await expect(canvas.getByText('xterm.js serial · connected')).toHaveAttribute('role', 'status')
    await userEvent.click(canvas.getByRole('button', { name: 'Reconnect' }))
    await expect(args.onConnect).toHaveBeenCalledOnce()
  },
}
export const Connecting: Story = { args: { status: 'connecting' }, play: ({ canvas }) => expect(canvas.getByRole('button', { name: 'Connect' })).toBeVisible() }
export const Closed: Story = { args: { status: 'disconnected', message: 'The console closed. The VM may have stopped, or someone else opened its console.' } }
export const Failed: Story = {
  args: { status: 'error', message: `The console did not open: ${'virtualmachineinstance.kubevirt.io-'.repeat(6)}` },
  play: ({ canvas }) => expect(canvas.getByRole('alert')).toHaveTextContent(/^The console did not open/),
}
/** In a window of its own there is no other window to open. */
export const Standalone: Story = { args: { standalone: true }, play: ({ canvas }) => expect(canvas.queryByRole('button', { name: 'Open in a new window' })).toBeNull() }

/** A console takes Tab and Escape for the guest. Shift+F6 is the way back out. */
export const LeftByKeyboard: Story = {
  async play({ canvas }) {
    const user = await realUser()
    canvas.getByRole('textbox').focus()
    await user.keyboard('{Tab}{F6}')
    await expect(canvas.getByRole('textbox')).toHaveFocus()
    await user.keyboard('{Shift>}{F6}{/Shift}')
    await expect(canvas.getByRole('button', { name: 'Reconnect' })).toHaveFocus()
    await expect(keys.mock.calls.flat()).toEqual(['Tab', 'F6', 'Shift'])
  },
}

const withOpen = (answer: Window | null): Story['beforeEach'] => () => {
  const open = window.open
  window.open = fn(() => answer)
  return () => void (window.open = open)
}
export const InItsOwnWindow: Story = {
  beforeEach: withOpen(window),
  async play({ canvas }) {
    await userEvent.click(canvas.getByRole('button', { name: 'Open in a new window' }))
    await expect(window.open).toHaveBeenCalledWith('/console/virtual-machines/web-1?kind=serial', 'serial-virtual-machines-web-1', 'width=980,height=640')
    await expect(canvas.queryByRole('alert')).toBeNull()
  },
}
/** Said where it can be seen in full screen too, where a toast cannot. */
export const PopupBlocked: Story = {
  args: { kind: 'vnc' },
  beforeEach: withOpen(null),
  async play({ canvas }) {
    await userEvent.click(canvas.getByRole('button', { name: 'Open in a new window' }))
    await expect(canvas.getByRole('alert')).toHaveTextContent('The browser blocked the new window.')
    await userEvent.click(canvas.getByRole('button', { name: 'Reconnect' }))
    await waitFor(() => expect(canvas.queryByRole('alert')).toBeNull())
  },
}

export const FullScreen: Story = {
  async play({ canvas }) {
    const user = await realUser()
    await user.click(canvas.getByRole('button', { name: 'Full screen' }))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Leave full screen' })).toBeVisible())
    await expect(document.fullscreenElement).toContainElement(canvas.getByRole('textbox'))
    await user.click(canvas.getByRole('button', { name: 'Leave full screen' }))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Full screen' })).toBeVisible())
    await expect(document.fullscreenElement).toBeNull()
  },
}
export const FullScreenRefused: Story = {
  beforeEach: () => {
    const { requestFullscreen } = Element.prototype
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('Permissions check failed'))
    return () => void (Element.prototype.requestFullscreen = requestFullscreen)
  },
  async play({ canvas }) {
    await userEvent.click(canvas.getByRole('button', { name: 'Full screen' }))
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The browser did not allow the full screen.'))
  },
}
/** A phone's browser may have no full screen at all. */
export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  beforeEach: () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true })
    return () => void delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled
  },
  play: ({ canvas }) => expect(canvas.queryByRole('button', { name: 'Full screen' })).toBeNull(),
}
