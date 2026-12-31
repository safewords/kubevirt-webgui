import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { NAMESPACE, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { INSTANCE } from '@/test/fixtures/machines'
import { calls, fail, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmConsole from './VmConsole.vue'

/** No machine answers here: what is asked for is what counts. */
const noAnswer = fail(503, 'Unavailable', 'the machine does not answer')

const meta = {
  title: 'Virtual machine/VmConsole',
  component: VmConsole as never,
  render: panel(VmConsole, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { gateway: { 'console.ticket': noAnswer } } },
} satisfies Meta
export default meta
type Story = StoryObj

const having = (devices: object) => ({ app: { objects: () => [vm('web-1'), vmi('web-1', { spec: { domain: { devices } } })], gateway: { 'console.ticket': noAnswer } } })
const toggle = (canvas: any, name: RegExp) => canvas.getByRole('button', { name })
const asked = (...kinds: string[]) => waitFor(() => expect(calls('console.ticket').map((c) => c.kind)).toEqual(kinds))

export const Screen: Story = {
  async play({ canvas }) {
    await asked('vnc')
    await userEvent.click(toggle(canvas, /^Serial/))
    await asked('vnc', 'serial')
    await expect(toggle(canvas, /^noVNC/)).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle(canvas, /^noVNC/))
    await asked('vnc', 'serial', 'vnc')
    await expect(toggle(canvas, /^noVNC/)).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(toggle(canvas, /^Serial/))
    await asked('vnc', 'serial', 'vnc', 'serial')
  },
}

export const OnlySerial: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: having({ autoattachGraphicsDevice: false }),
  async play({ canvas }) {
    await waitFor(() => expect(calls('console.ticket').at(-1)?.kind).toBe('serial'))
    await expect(toggle(canvas, /^noVNC/)).toBeDisabled()
  },
}

/** Its serial console is taken away while it is on screen, and then it stops. */
export const OnlyScreen: Story = {
  async play({ canvas }) {
    await asked('vnc')
    await userEvent.click(toggle(canvas, /^Serial/))
    await asked('vnc', 'serial')
    theCluster().change(INSTANCE, { spec: { domain: { devices: { autoattachSerialConsole: false } } } })
    await asked('vnc', 'serial', 'vnc')
    await waitFor(() => expect(toggle(canvas, /^Serial/)).toBeDisabled())
    theCluster().delete(INSTANCE)
    await expect(await canvas.findByText('The VM is not running')).toBeVisible()
  },
}

export const Neither: Story = {
  parameters: having({ autoattachGraphicsDevice: false, autoattachSerialConsole: false }),
  async play({ canvas }) {
    await expect(await canvas.findByText('This VM has no console')).toBeVisible()
  },
}

export const Stopped: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The VM is not running')).toBeVisible()
    await userEvent.click(toggle(canvas, /^Serial/))
    await expect(toggle(canvas, /^Serial/)).toHaveAttribute('aria-pressed', 'true')
  },
}
