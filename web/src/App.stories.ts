import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { sockets } from '../.storybook/kit/mockSocket.js'
import { hello } from '@/test/fixtures/session'
import { losesConnection, PHONE } from '@/test/fixtures/shell'
import { greetWith } from '@/test/gateway'
import { gateway } from '@/api/gateway'
import { useSession } from '@/stores/session'
import App from './App.vue'

const meta = {
  title: 'Views/App',
  component: App,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof App>
export default meta
type Story = StoryObj<typeof meta>

const banner = () => screen.queryByText(/^(Connection to the server lost|Cannot reach the server)/)

export const Connected: Story = {
  async play() {
    await expect(banner()).toBeNull()
  },
}

/** A moment without a connection is nothing to talk about. A longer one is, until it is over. */
export const ConnectionLost: Story = {
  parameters: { app: { connection: 'lost' } },
  beforeEach: () => {
    greetWith({ silent: true })
    return losesConnection()
  },
  async play() {
    await expect(banner()).toBeNull()
    await waitFor(() => expect(banner()).toHaveTextContent('Connection to the server lost. Reconnecting…'), { timeout: 4000 })
    await waitFor(() => expect(sockets.at(-1)?.readyState).toBe(1))
    sockets.at(-1)!.receive({ op: 'hello', ...hello })
    await waitFor(() => expect(banner()).toBeNull())
  },
}

/** The page came, but the server never answers: a proxy without WebSockets, say. */
export const NeverConnected: Story = {
  globals: PHONE,
  parameters: { app: { connection: 'silent', cold: true, session: 'anonymous' } },
  // Known to be signed out: the first page does not wait for the server then.
  beforeEach: () => {
    useSession().status = 'anonymous'
    gateway.hello.value = null
  },
  async play() {
    await waitFor(() => expect(banner()).toHaveTextContent(/^Cannot reach the server at ws:\/\/.+\/ws\. Trying again\./), { timeout: 8000 })
  },
}
