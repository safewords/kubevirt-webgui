import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { kubevirt, stoppedVm } from '@/test/fixtures/objects'
import { closedAgain, opened, twice, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, never } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import CloneDialog from './CloneDialog.vue'

const meta = {
  title: 'Virtual machine/CloneDialog',
  component: CloneDialog as never,
  render: vmDialog(CloneDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const clone = () => screen.getByRole('button', { name: 'Clone' })
const target = () => screen.getByLabelText('Name of the new VM') as HTMLInputElement

export const Cloned: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByText(/The VM is running/)).toBeVisible()
    await expect(target()).toHaveValue('web-1-clone')
    await user.fill(target(), 'database')
    await expect(await screen.findByText('A VM with that name already exists')).toBeVisible()
    await expect(clone()).toBeDisabled()
    await user.fill(target(), 'web-2')
    await user.click(screen.getByLabelText('Copy annotations and notes'))
    await user.click(clone())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('vm.clone')).toEqual([expect.objectContaining({ name: 'web-1', target: 'web-2', labelFilters: ['*'], annotationFilters: ['!*'] })])
  },
}

/** Asked for again and again, it is still one clone. */
export const OnlyOnce: Story = {
  parameters: { app: { gateway: { 'vm.clone': never } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByLabelText('Copy labels and tags'))
    twice(clone())
    target().focus()
    await user.keyboard('{Enter}')
    await expect(await screen.findByRole('button', { name: 'Starting…' })).toBeDisabled()
    await expect(calls('vm.clone')).toEqual([expect.objectContaining({ labelFilters: ['!*'] })])
  },
}

export const LongName: Story = {
  args: { on: { kind: 'vm', name: `${'reporting-'.repeat(5)}eu-2-west`, namespace: 'virtual-machines' } },
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { objects: () => [stoppedVm(`${'reporting-'.repeat(5)}eu-2-west`)] } },
  async play() {
    await opened()
    await expect(target().value).toMatch(/[a-z0-9]-clone$/)
    await expect(clone()).toBeEnabled()
    await expect(screen.queryByText(/The VM is running/)).toBeNull()
  },
}

export const SwitchedOff: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), kubevirt({ spec: { configuration: { developerConfiguration: { featureGates: [] } } } })] } },
  async play() {
    await opened()
    await expect(await screen.findByText('Cloning is switched off')).toBeVisible()
    await expect(clone()).toBeDisabled()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'vm.clone': fail(403, 'Forbidden', 'virtualmachineclones is forbidden') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(clone())
    await expect(await screen.findByRole('alert')).toHaveTextContent('virtualmachineclones is forbidden')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Closed: Story = { play: closedAgain }
