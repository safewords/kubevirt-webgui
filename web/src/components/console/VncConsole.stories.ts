import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, ref } from 'vue'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { realUser } from '../../../.storybook/kit/user.js'
import { fail, never } from '@/test/gateway'
import { consoles, consoleTicket } from '@/test/fixtures/consoles'
import { vncServer, type Guest } from '@/test/fixtures/vnc'
import { gateway } from '@/api/gateway'
import VncConsole from './VncConsole.vue'

const shown = ref(true)
const meta = {
  title: 'Console/VncConsole',
  component: VncConsole,
  args: { namespace: 'virtual-machines', name: 'web-1' },
  parameters: { app: { gateway: consoleTicket } },
  render: (args) => () => h('main', { class: 'h-96' }, [h('h1', { class: 'sr-only' }, 'web-1'), shown.value ? h(VncConsole, args) : 'Another panel']),
  beforeEach: () => void (shown.value = true),
} satisfies Meta<typeof VncConsole>
export default meta
type Story = StoryObj<typeof meta>

const picture = () => screen.getByRole('application', { name: 'Screen of web-1. Shift+F6 leaves it.' })
const state = (text: string) => waitFor(() => expect(screen.getByText(text)).toBeVisible())
/** A guest answers on the latest socket. */
async function connected(count = 1): Promise<Guest> {
  await waitFor(() => expect(consoles()).toHaveLength(count))
  const guest = vncServer(consoles().at(-1)!)
  await state('noVNC · connected')
  return guest
}
const pressed = (name: string) => userEvent.click(screen.getByRole('button', { name }))

/** The picture of the guest, which has the keyboard right away. */
export const Connected: Story = {
  async play() {
    const guest = await connected()
    await expect(picture()).toHaveFocus()
    await waitFor(() => expect((picture() as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 200, 40).data.some((value, i) => i % 4 < 3 && value > 150)).toBe(true))
    const user = await realUser()
    await user.keyboard('ls{Enter}')
    await waitFor(() => expect(guest.typed()).toEqual([0x6c, 0x73, 0xff0d]))
  },
}
export const Connecting: Story = {
  parameters: { app: { gateway: { 'console.ticket': never } } },
  async play({ canvas }) {
    await expect(canvas.getByText('Connecting to virtual-machines/web-1…')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Keys' })).toBeDisabled()
    await pressed('Actual size')
    await expect(canvas.getByRole('button', { name: 'Fit to window' })).toBeVisible()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { gateway: { 'console.ticket': fail(403, 'Forbidden', 'you may not open consoles in "virtual-machines"') } } },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The console did not open: you may not open consoles in "virtual-machines"')),
}
/** The server took the ticket, and then could not reach the machine. */
export const Refused: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(consoles()).toHaveLength(1))
    consoles()[0].close(1000, 'virtualmachineinstance web-1 is not running')
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The console did not open: virtualmachineinstance web-1 is not running'))
    await state('noVNC · error')
  },
}
export const RefusedByTheVm: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(consoles()).toHaveLength(1))
    vncServer(consoles()[0], { refuse: 'too many viewers' })
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The VM refused the connection: too many viewers'))
    await waitFor(() => expect(consoles()[0].readyState).toBe(3))
  },
}
export const RefusedWithoutAReason: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(consoles()).toHaveLength(1))
    vncServer(consoles()[0], { refuse: '' })
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The VM refused the connection: no reason given'))
  },
}
export const NotVnc: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(consoles()[0]?.readyState).toBe(1))
    consoles()[0].receive(new TextEncoder().encode('HTTP/1.1 200\n').buffer)
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The VM sent something that noVNC does not understand.'))
  },
}

/** The machine stopped, or someone else took the console. That is no fault. */
export const Closed: Story = {
  async play({ canvas }) {
    await connected()
    consoles()[0].close(1000, 'console closed')
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent(/^The console closed\./))
    await state('noVNC · disconnected')
  },
}
/** The network went away. Connecting again brings it back. */
export const Dropped: Story = {
  async play({ canvas }) {
    await connected()
    consoles()[0].drop()
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The connection to the console was lost.'))
    await userEvent.click(canvas.getAllByRole('button', { name: 'Connect' })[1])
    await connected(2)
    await expect(picture()).toBeVisible()
  },
}

/** The end of the old connection does not take the new one with it. */
export const Reconnected: Story = {
  async play() {
    await connected()
    await pressed('Reconnect')
    const guest = await connected(2)
    await waitFor(() => expect(consoles()[0].readyState).toBe(3))
    await state('noVNC · connected')
    await expect(document.querySelectorAll('canvas')).toHaveLength(1)
    await pressed('Keys')
    await userEvent.click(screen.getByRole('button', { name: 'Escape' }))
    await waitFor(() => expect(guest.typed()).toEqual([0xff1b]))
  },
}

/** Someone who is typing elsewhere keeps the keyboard. */
export const DoesNotTakeTheKeyboard: Story = {
  render: (args) => () => h('main', { class: 'h-96' }, [h('h1', { class: 'sr-only' }, 'web-1'), h('input', { 'aria-label': 'Search', class: 'input' }), h(VncConsole, args)]),
  async play({ canvas }) {
    const search = canvas.getByRole('textbox', { name: 'Search' })
    search.focus()
    await connected()
    await expect(search).toHaveFocus()
  },
}

/** Leaving the panel hangs up, and stops everything that was running. */
export const Left: Story = {
  async play({ canvas }) {
    await connected()
    shown.value = false
    await waitFor(() => expect(canvas.getByText('Another panel')).toBeVisible())
    await waitFor(() => expect(consoles()[0].readyState).toBe(3))
    await expect(consoles()).toHaveLength(1)
  },
}

/** Keys the browser or the desktop keeps for itself. */
export const SpecialKeys: Story = {
  async play() {
    const guest = await connected()
    for (const [name, ...keysyms] of [
      ['Ctrl+Alt+Del', 0xffe3, 0xffe9, 0xffff],
      ['Ctrl+Alt+F1', 0xffe3, 0xffe9, 0xffbe],
      ['Ctrl+Alt+F2', 0xffe3, 0xffe9, 0xffbf],
      ['Ctrl+Alt+F7', 0xffe3, 0xffe9, 0xffc4],
      ['Ctrl+Alt+Backspace', 0xffe3, 0xffe9, 0xff08],
      ['Alt+Tab', 0xffe9, 0xff09],
      ['Super (Windows key)', 0xffeb],
    ] as Array<[string, ...number[]]>) {
      guest.keys.length = 0
      await pressed('Keys')
      await userEvent.click(screen.getByRole('button', { name }))
      await waitFor(() => expect(guest.keys).toEqual([...keysyms.map((k) => [k, true]), ...keysyms.toReversed().map((k) => [k, false])]))
    }
  },
}

const withClipboard = (read: () => Promise<string>): Story['beforeEach'] => () => {
  shown.value = true
  const { readText } = navigator.clipboard
  navigator.clipboard.readText = read
  return () => void (navigator.clipboard.readText = readText)
}
export const Pasted: Story = {
  beforeEach: withClipboard(async () => 'a\tb\r\n€'),
  async play() {
    const guest = await connected()
    await pressed('Paste')
    await waitFor(() => expect(guest.typed()).toEqual([0x61, 0xff09, 0x62, 0xff0d, 0x010020ac]))
    await expect(picture()).toHaveFocus()
  },
}
export const NothingToPaste: Story = {
  beforeEach: withClipboard(async () => ''),
  async play({ canvas }) {
    await connected()
    await pressed('Paste')
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('There is no text on the clipboard.'))
    await pressed('Reconnect')
    await waitFor(() => expect(canvas.queryByRole('alert')).toBeNull())
  },
}
const refused = withClipboard(() => Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError')))
/** Without access to the clipboard it asks for the text. */
export const PasteAsksForTheText: Story = {
  beforeEach: refused,
  async play() {
    const guest = await connected()
    await pressed('Paste')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Text to type into the VM' })).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(guest.keys).toEqual([])
    await pressed('Paste')
    await userEvent.type(await screen.findByRole('textbox', { name: 'Text to type into the VM' }), 'hi')
    await userEvent.click(screen.getByRole('button', { name: 'Type it' }))
    await waitFor(() => expect(guest.typed()).toEqual([0x68, 0x69]))
  },
}
/** The machine stopped while the dialog was open. */
export const PastedTooLate: Story = {
  beforeEach: refused,
  async play({ canvas }) {
    await connected()
    await pressed('Paste')
    await userEvent.type(await screen.findByRole('textbox', { name: 'Text to type into the VM' }), 'hi')
    consoles()[0].close(1000, 'console closed')
    await waitFor(() => expect(canvas.getByText(/^The console closed/)).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Type it' }))
    await waitFor(() => expect(canvas.getByText(/^The text was not typed/)).toBeVisible())
  },
}

/** Shift+F6 leaves, and the guest does not go on with Shift held down. */
export const LeftByKeyboard: Story = {
  async play({ canvas }) {
    const guest = await connected()
    const user = await realUser()
    await user.keyboard('{Shift>}{F6}{/Shift}')
    await expect(canvas.getByRole('button', { name: 'Reconnect' })).toHaveFocus()
    await waitFor(() => expect(guest.keys).toEqual([[0xffe1, true], [0xffe1, false]]))
  },
}

export const ActualSize: Story = {
  async play() {
    await pressed('Actual size')
    await connected()
    await waitFor(() => expect(picture().getBoundingClientRect().width).toBe(320))
    await pressed('Fit to window')
    await waitFor(() => expect(picture().getBoundingClientRect().width).not.toBe(320))
    await pressed('Actual size')
  },
}
export const Phone: Story = {
  args: { standalone: true },
  globals: { viewport: { value: 'phone320' } },
  async play() {
    await expect(gateway.state.value).toBe('open')
    await connected()
  },
}
