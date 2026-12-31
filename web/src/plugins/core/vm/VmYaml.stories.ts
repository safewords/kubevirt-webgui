import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { NAMESPACE, vmi } from '@/test/fixtures/objects'
import { INSTANCE } from '@/test/fixtures/machines'
import { theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmYaml from './VmYaml.vue'

const meta = {
  title: 'Virtual machine/VmYaml',
  component: VmYaml as never,
  render: panel(VmYaml, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const tab = (canvas: any, name: string) => canvas.getByRole('button', { name })
const shown = (canvas: any, name: RegExp) => canvas.findByRole('textbox', { name })

export const Machine: Story = {
  async play({ canvas }) {
    await expect(await shown(canvas, /^VirtualMachine web-1/)).toHaveTextContent('kind: VirtualMachine')
    await userEvent.click(canvas.getByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(tab(canvas, 'VirtualMachineInstance')).toBeEnabled())
    await userEvent.click(tab(canvas, 'VirtualMachineInstance'))
    await expect(await shown(canvas, /^VirtualMachineInstance web-1/)).toHaveTextContent('kind: VirtualMachineInstance')
    // An edit is still there after a look at the instance.
    await userEvent.click(tab(canvas, 'VirtualMachine'))
    await expect(canvas.getByRole('button', { name: 'Save' })).toBeVisible()
  },
}

/** The VM stops while its instance is on screen. */
export const InstanceGone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play({ canvas }) {
    await waitFor(() => expect(tab(canvas, 'VirtualMachineInstance')).toBeEnabled())
    await userEvent.click(tab(canvas, 'VirtualMachineInstance'))
    theCluster().delete(INSTANCE)
    await expect(await shown(canvas, /^VirtualMachine web-1/)).toBeVisible()
    await expect(tab(canvas, 'VirtualMachine')).toHaveAttribute('aria-pressed', 'true')
    await expect(tab(canvas, 'VirtualMachineInstance')).toBeDisabled()
  },
}

/** An instance that no VM stands behind. */
export const Standalone: Story = {
  parameters: { app: { objects: () => [vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await shown(canvas, /^VirtualMachineInstance web-1/)).toHaveTextContent('kind: VirtualMachineInstance')
    await expect(tab(canvas, 'VirtualMachine')).toBeDisabled()
    await expect(canvas.queryByRole('button', { name: 'Edit' })).toBeNull()
  },
}
