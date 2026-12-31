import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, stoppedVm, vmi } from '@/test/fixtures/objects'
import { APP, scrollable } from '@/test/fixtures/machines'
import { theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmOptions from './VmOptions.vue'

const meta = {
  title: 'Virtual machine/VmOptions',
  component: VmOptions as never,
  render: panel(VmOptions, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
  afterEach: scrollable,
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: string) => canvas.findByRole('button', { name })
const edit = (canvas: any) => canvas.getByRole('button', { name: 'Edit' })

export const Options: Story = {
  async play({ canvas }) {
    await expect(await row(canvas, 'Notes')).toBeVisible()
    await expect(edit(canvas)).toBeDisabled()
    ;(await row(canvas, 'Run strategy (start at boot)')).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(edit(canvas)).toBeEnabled())
    await userEvent.click(edit(canvas))
    const dialog = await screen.findByRole('dialog', { name: 'Run strategy' })
    await expect(dialog).toHaveTextContent('Halted shuts it down')
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Run strategy' }), 'Manual')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(theCluster().get(APP).spec.runStrategy).toBe('Manual'))
    await expect(await canvas.findByText('Manual')).toBeVisible()
    await userEvent.dblClick(await row(canvas, 'Shutdown timeout'))
    await expect(await screen.findByRole('dialog', { name: 'Shutdown timeout' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  },
}

export const ReadOnly: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { denied: ['patch virtualmachines'], objects: () => [stoppedVm('web-1', { spec: { template: { spec: { nodeSelector: { ['example.com/' + 'long-'.repeat(12) + 'label']: 'value' } } } } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Read-only: you may not change this VM.')).toBeVisible()
    await userEvent.dblClick(await row(canvas, 'Notes'))
    await expect(screen.queryByRole('dialog')).toBeNull()
    await expect(edit(canvas)).toBeDisabled()
  },
}

/** An instance that no VM stands behind. */
export const Standalone: Story = {
  parameters: { app: { objects: () => [vmi('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/a standalone instance has none/)).toBeVisible()
  },
}
