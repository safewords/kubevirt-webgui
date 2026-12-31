import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { hello, user } from '@/test/fixtures/session'
import { PHONE, wentTo, withAddress } from '@/test/fixtures/shell'
import { calls, fail, never } from '@/test/gateway'
import { gateway } from '@/api/gateway'
import { useSession } from '@/stores/session'
import LoginView from './LoginView.vue'

const refused = fail(401, 'Unauthorized', 'the token is not valid')
const meta = {
  title: 'Views/LoginView',
  component: LoginView,
  parameters: { layout: 'fullscreen', route: '/login', app: { session: 'anonymous' } },
  render: withAddress(LoginView, 'div'),
} satisfies Meta<typeof LoginView>
export default meta
type Story = StoryObj<typeof meta>

const token = () => screen.getByRole('textbox', { name: 'Bearer token' })
const signIn = () => screen.getByRole('button', { name: /^Sign/ })
const logins = () => calls('auth.login')

/** Back to where the link meant to go. A token pasted with a line end is taken without it. */
export const Token: Story = {
  parameters: { route: '/login?next=/n/vm/lab/web-1/hardware' },
  async play() {
    await expect(screen.getByRole('heading', { level: 1, name: 'Sign in with your cluster credentials' })).toBeVisible()
    await expect(document.title).toBe('Sign in · kubevirt-webgui')
    await userEvent.click(token())
    await userEvent.paste('  eyJhbGciOi.example\n')
    await userEvent.click(signIn())
    await wentTo('/n/vm/lab/web-1/hardware')
    await expect(logins()).toEqual([{ token: 'eyJhbGciOi.example' }])
  },
}

/** A link cannot send anyone to another site. */
export const LinkToElsewhere: Story = {
  parameters: { route: '/login?next=//evil.example/login' },
  async play() {
    await userEvent.type(token(), 'a-token{Enter}')
    await wentTo('/dc')
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'auth.login': refused } } },
  async play() {
    await userEvent.type(token(), 'a-token{Enter}')
    await expect(await screen.findByText('the token is not valid')).toBeVisible()
    await expect(token()).toHaveValue('a-token')
    await expect(signIn()).toHaveTextContent('Sign in')
  },
}

export const NoToken: Story = {
  async play() {
    await userEvent.click(signIn())
    await expect(token()).toHaveFocus()
    await expect(token()).toHaveAttribute('aria-invalid', 'true')
    await expect(token()).toHaveAccessibleDescription(/^Paste a token first/)
    await expect(logins()).toEqual([])
    await userEvent.type(token(), 'a')
    await expect(token()).not.toHaveAttribute('aria-invalid')
  },
}

/** Enter twice is one attempt. */
export const SigningIn: Story = {
  parameters: { app: { gateway: { 'auth.login': never } } },
  async play() {
    await userEvent.type(token(), 'a-token{Enter}{Enter}')
    await expect(signIn()).toHaveTextContent('Signing in…')
    await expect(logins()).toHaveLength(1)
  },
}

export const ShowTheToken: Story = {
  async play() {
    const hidden = () => getComputedStyle(token()).getPropertyValue('-webkit-text-security') === 'disc'
    await userEvent.type(token(), 'a-token')
    await expect(hidden()).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Show the token' }))
    await expect(hidden()).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Hide the token' }))
    await expect(hidden()).toBe(true)
  },
}

const config = (extra: string) => `
apiVersion: v1
kind: Config
users:
  - { name: ada, user: { token: ada-token } }
  - { name: grace, user: { token: grace-token } }
  - { name: robot, user: { client-certificate-data: LS0t } }
  - { name: nobody }
contexts:
  - { name: robot@lab, context: { cluster: lab, user: robot } }
  - { name: ada@lab, context: { cluster: lab, user: ada } }
  - { name: grace@lab, context: { cluster: lab, user: grace } }
  - { name: empty }
${extra}`
const pick = (text: string) => userEvent.upload(screen.getByLabelText('Kubeconfig file'), new File([text], 'config'))

/** Its current context first; another one can be chosen. */
export const Kubeconfig: Story = {
  async play() {
    await userEvent.click(screen.getByRole('button', { name: 'From kubeconfig' }))
    await pick(config('current-context: grace@lab'))
    await waitFor(() => expect(token()).toHaveValue('grace-token'))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Context of the kubeconfig' }), 'context ada@lab (user ada)')
    await expect(token()).toHaveValue('ada-token')
    await userEvent.click(signIn())
    await waitFor(() => expect(logins()).toEqual([{ token: 'ada-token' }]))
  },
}

export const KubeconfigWithoutCurrentContext: Story = {
  async play() {
    await pick(config(''))
    await waitFor(() => expect(token()).toHaveValue('ada-token'))
  },
}

/** Files that are no kubeconfig, or hold no token, are answered in words. */
export const WrongFiles: Story = {
  async play() {
    const noTokens = /^That kubeconfig has no token-based users/
    for (const text of ['just text', 'users: { ada: {} }\ncontexts: 3', 'users: [null]\ncontexts: [null]']) {
      await pick(text)
      await expect(await screen.findByText(noTokens)).toBeVisible()
    }
    for (const text of ['', 'users: [']) {
      await pick(text)
      await expect(await screen.findByText(/^Could not read the kubeconfig: /)).toBeVisible()
    }
    await expect(token()).toHaveValue('')
    // The person closed the file dialog without choosing one.
    screen.getByLabelText('Kubeconfig file').dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => expect(screen.queryByText(/^Could not read/)).toBeNull())
  },
}

export const ServerIdentity: Story = {
  parameters: { app: { hello: { auth: { ...hello.auth, methods: ['token', 'server'] } } } },
  async play() {
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Realm' }), 'Server identity (local kubeconfig)')
    await expect(screen.getByText('Single-user mode')).toBeVisible()
    await userEvent.click(signIn())
    await wentTo('/dc')
    await expect(logins()).toEqual([{ method: 'server' }])
  },
}

/** Everyone is let in without this screen. When that fails it says why. */
export const OpenAccessFailed: Story = {
  parameters: { app: { hello: { auth: { methods: ['server'], open: true, required: false } }, gateway: { 'auth.login': fail(403, 'Forbidden', 'the server has no identity of its own') } } },
  async play() {
    await expect(await screen.findByText('the server has no identity of its own')).toBeVisible()
    await expect(screen.getByRole('combobox', { name: 'Realm' })).toHaveValue('server')
  },
}

export const Expired: Story = {
  parameters: { route: '/login?expired=1&next=/c/node/heron' },
  async play() {
    await expect(screen.getByText('Your session has expired. Please sign in again.')).toBeVisible()
  },
}

/** The server is slow: a stored session comes back while this is on screen. */
export const Connecting: Story = {
  parameters: { route: '/login?next=/c/node/heron', app: { connection: 'silent' } },
  beforeEach: () => {
    useSession().status = 'starting'
    gateway.hello.value = null
  },
  async play() {
    await expect(await screen.findByText('connecting…')).toBeVisible()
    useSession().status = 'anonymous'
    await wentTo('/login?next=/c/node/heron')
    useSession().$patch({ user, status: 'authenticated' })
    await wentTo('/c/node/heron')
  },
}

export const LongNamesOnAPhone: Story = {
  globals: PHONE,
  parameters: { app: { hello: { server: { ...hello.server, product: 'The machines of a rather large organisation', cluster: `https://${'a-very-long-name.'.repeat(6)}example.com:6443/` } }, gateway: { 'auth.login': fail(401, 'Unauthorized', `the token of ${'a-very-long-name-'.repeat(8)} is not valid`) } } },
  async play() {
    await userEvent.type(token(), 'a-token{Enter}')
    await expect(await screen.findByText(/is not valid$/)).toBeVisible()
  },
}
