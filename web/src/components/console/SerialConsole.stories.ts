import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, ref } from 'vue'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { realUser } from '../../../.storybook/kit/user.js'
import { fail, never } from '@/test/gateway'
import { consoles, consoleTicket } from '@/test/fixtures/consoles'
import { serialServer } from '@/test/fixtures/serial'
import SerialConsole from './SerialConsole.vue'

const shown = ref(true)
const meta = {
  title: 'Console/SerialConsole',
  component: SerialConsole,
  args: { namespace: 'virtual-machines', name: 'web-1' },
  parameters: { app: { gateway: consoleTicket } },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'web-1'), h('input', { 'aria-label': 'Search', class: 'input' }), h('div', { class: 'h-80' }, shown.value ? h(SerialConsole, args) : 'Another panel')]),
  beforeEach: () => void (shown.value = true),
} satisfies Meta<typeof SerialConsole>
export default meta
type Story = StoryObj<typeof meta>

const terminal = () => screen.getByRole('textbox', { name: 'Serial console of web-1. Shift+F6 leaves it.' })
const state = (text: string) => waitFor(() => expect(screen.getByText(text)).toBeVisible())
const lines = () => document.querySelector('.xterm-rows')!.textContent!.replace(/\u00a0/g, ' ')
async function connected(count = 1) {
  await waitFor(() => expect(consoles()).toHaveLength(count))
  const guest = serialServer(consoles().at(-1)!)
  await state('xterm.js serial · connected')
  return guest
}

/** What is typed goes to the guest, and what the guest says is shown. */
export const Connected: Story = {
  async play() {
    const guest = await connected()
    await expect(terminal()).toHaveFocus()
    await waitFor(() => expect(lines()).toContain('[Connected to virtual-machines/web-1. Press Enter if there is no prompt.]'))
    const user = await realUser()
    await user.keyboard('{Enter}root')
    await waitFor(() => expect(guest.typed()).toBe('\rroot'))
    await waitFor(() => expect(lines()).toContain('web-1 login: root'))
  },
}
/** What is typed before there is a connection goes nowhere. */
export const Connecting: Story = {
  parameters: { app: { gateway: { 'console.ticket': never } } },
  async play() {
    await state('xterm.js serial · connecting')
    terminal().focus()
    const user = await realUser()
    await user.keyboard('x')
    await expect(consoles()).toEqual([])
  },
}
export const NotAllowed: Story = {
  parameters: { app: { gateway: { 'console.ticket': fail(403, 'Forbidden', 'you may not open consoles in "virtual-machines"') } } },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The console did not open: you may not open consoles in "virtual-machines"')),
}
export const Refused: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(consoles()).toHaveLength(1))
    consoles()[0].close(1000, 'virtualmachineinstance web-1 is not running')
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('virtualmachineinstance web-1 is not running'))
  },
}
export const Closed: Story = {
  async play() {
    await connected()
    consoles()[0].close(1000, 'console closed')
    await state('xterm.js serial · disconnected')
    await waitFor(() => expect(lines()).toContain('[The console closed.'))
  },
}
/** What was there stays on the screen, and connecting again goes on below it. */
export const Dropped: Story = {
  async play({ canvas }) {
    const guest = await connected()
    guest.say('Welcome\r\n')
    consoles()[0].drop()
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('The connection to the console was lost.'))
    await userEvent.click(canvas.getByRole('button', { name: 'Connect' }))
    await connected(2)
    await expect(canvas.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(lines()).toMatch(/Welcome.*lost.*Connected/))
  },
}
/** The last words of the old connection do not end up in the new one. */
export const Reconnected: Story = {
  async play({ canvas }) {
    await connected()
    await userEvent.click(canvas.getByRole('button', { name: 'Reconnect' }))
    consoles()[0].receive(new TextEncoder().encode('too late').buffer)
    await connected(2)
    await waitFor(() => expect(consoles()[0].readyState).toBe(3))
    await state('xterm.js serial · connected')
    await expect(lines()).not.toContain('too late')
  },
}
export const Left: Story = {
  async play({ canvas }) {
    await connected()
    shown.value = false
    await waitFor(() => expect(canvas.getByText('Another panel')).toBeVisible())
    await waitFor(() => expect(consoles()[0].readyState).toBe(3))
  },
}

/** Someone who is typing elsewhere keeps the keyboard. */
export const DoesNotTakeTheKeyboard: Story = {
  async play({ canvas }) {
    canvas.getByRole('textbox', { name: 'Search' }).focus()
    await connected()
    await expect(canvas.getByRole('textbox', { name: 'Search' })).toHaveFocus()
  },
}
export const LeftByKeyboard: Story = {
  async play({ canvas }) {
    const guest = await connected()
    const user = await realUser()
    await user.keyboard('{Shift>}{F6}{/Shift}')
    await expect(canvas.getByRole('button', { name: 'Reconnect' })).toHaveFocus()
    await expect(guest.typed()).toBe('')
  },
}
export const Phone: Story = { args: { standalone: true }, globals: { viewport: { value: 'phone320' } }, play: async () => void (await connected()) }
