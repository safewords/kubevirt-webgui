import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { faBox } from '@fortawesome/free-solid-svg-icons'
import { expect, fn, screen, spyOn, userEvent, waitFor } from 'storybook/test'
import { gateway } from '@/api/gateway'
import { install } from '@/plugins/registry'
import { page } from '@/services/page'
import { hello } from '@/test/fixtures/session'
import { losesConnection, PHONE, wentTo, withAddress } from '@/test/fixtures/shell'
import { calls } from '@/test/gateway'
import AppHeader from './AppHeader.vue'

const meta = {
  title: 'Layout/AppHeader',
  component: AppHeader,
  parameters: { layout: 'fullscreen' },
  render: withAddress(AppHeader, 'div'),
} satisfies Meta<typeof AppHeader>
export default meta
type Story = StoryObj<typeof meta>

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const account = () => button(/Account: ada@virtual-machines/)

export const SignedIn: Story = {
  async play() {
    await expect(await screen.findByText('Connected')).toBeInTheDocument()
    await expect(screen.getByRole('link', { name: 'Documentation' })).toHaveAttribute('target', '_blank')
    gateway.latency.value = 12
    await expect(await screen.findByText('Connected · 12 ms')).toBeInTheDocument()
    await userEvent.click(await button('Create'))
    await expect(await button('Create VM')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('link', { name: /^kubevirt-webgui/ }))
    await wentTo('/dc')
  },
}

/** The menu's entries go where they say. */
export const AccountMenu: Story = {
  async play() {
    await userEvent.click(await account())
    await userEvent.click(await button('My settings'))
    await wentTo('/dc/my-settings')
    await userEvent.click(await account())
    await userEvent.click(await button('Extensions'))
    await wentTo('/dc/extensions')
    await userEvent.click(await account())
    await userEvent.click(await button(/^Dark theme/))
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'))
    await userEvent.click(await account())
    await expect(await button(/^Dark theme ?✓ in use/)).toBeVisible()
    await userEvent.click(await button(/^Light theme/))
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'))
  },
}

const added = fn()
/** What a plugin adds comes after the built-in entries for a new machine. */
export const CreateMenu: Story = {
  beforeEach: () => {
    added.mockClear()
    install({ id: 'boxes', name: 'Boxes', setup: (api) => void api.createItem({ id: 'box', title: 'Add a box', icon: faBox, run: added }) }, 'external', () => true)
  },
  async play() {
    await userEvent.click(await button('Create'))
    await userEvent.click(await button('Add a box'))
    await expect(added).toHaveBeenCalledTimes(1)
    await expect(screen.queryByRole('button', { name: 'Add a box' })).toBeNull()
  },
}

export const SignOut: Story = {
  async play() {
    const go = spyOn(page, 'go').mockImplementation(() => {})
    await userEvent.click(await account())
    await userEvent.click(await button('Sign out'))
    await waitFor(() => expect(go).toHaveBeenCalledWith('/login'))
    await expect(calls('auth.logout')).toHaveLength(1)
    await expect(localStorage.getItem('kve.ticket')).toBeNull()
  },
}

/** Nobody signs in, so nobody signs out. */
export const OpenAccess: Story = {
  parameters: { app: { hello: { auth: { ...hello.auth, open: true } } } },
  async play() {
    await userEvent.click(await account())
    await expect(await button('Extensions')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  },
}

export const Disconnected: Story = {
  beforeEach: losesConnection,
  parameters: { app: { connection: 'lost' } },
  async play() {
    await expect(await screen.findByText('Disconnected, reconnecting…')).toBeInTheDocument()
  },
}

/** Before the server has said anything. */
export const Connecting: Story = {
  parameters: { app: { connection: 'silent', cold: true } },
  beforeEach: () => void (gateway.hello.value = null),
  async play() {
    await expect(await screen.findByText('Connecting…')).toBeInTheDocument()
    await expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
  },
}

/** The tree has no room beside the page: a button brings it. */
export const Phone: Story = {
  globals: PHONE,
  async play() {
    await userEvent.click(await button('Menu'))
    await userEvent.click(await screen.findByRole('treeitem', { name: /^database/ }))
    await wentTo('/n/vm/virtual-machines/database')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}

export const LongNames: Story = {
  parameters: {
    app: {
      hello: { server: { ...hello.server, product: 'The machines of a rather large organisation' } },
      gateway: { 'auth.resume': () => ({ user: { username: `a.very.long.name.of.a.person@${'department.'.repeat(5)}example.com`, uid: '1', groups: [] }, expires: Date.now() / 1000 + 30_000 }) },
    },
  },
}
