import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { sockets } from '../../.storybook/kit/mockSocket.js'
import { fail, never } from '@/test/gateway'
import ConsoleView from './ConsoleView.vue'

const meta = {
  title: 'Views/ConsoleView',
  component: ConsoleView,
  parameters: { layout: 'fullscreen', route: '/console/lab/web-1', app: { gateway: { 'console.ticket': never } } },
} satisfies Meta<typeof ConsoleView>
export default meta
type Story = StoryObj<typeof meta>

const heading = () => screen.getByRole('heading', { level: 1 })

export const Screen: Story = {
  async play() {
    await expect(heading()).toHaveTextContent('noVNC of lab/web-1')
    await expect(document.title).toBe('web-1 · noVNC · kubevirt-webgui')
  },
}

export const Serial: Story = {
  parameters: { route: '/console/lab/web-1?kind=serial', app: { gateway: { 'console.ticket': ({ params }: any) => ({ ticket: 'once', path: `/ws/console/${params.kind}` }) } } },
  async play() {
    await expect(heading()).toHaveTextContent('Serial console of lab/web-1')
    await expect(document.title).toBe('web-1 · Serial console · kubevirt-webgui')
    await waitFor(() => expect(sockets.at(-1)!.url).toMatch(/\/ws\/console\/serial$/))
  },
}

export const NoPermission: Story = {
  parameters: { app: { gateway: { 'console.ticket': fail(403, 'Forbidden', 'you may not open the console of lab/web-1') } } },
}
