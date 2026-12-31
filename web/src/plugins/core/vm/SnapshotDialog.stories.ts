import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { condition, kubevirt, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { closedAgain, opened, twice, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, never } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import SnapshotDialog from './SnapshotDialog.vue'

const meta = {
  title: 'Virtual machine/SnapshotDialog',
  component: SnapshotDialog as never,
  render: vmDialog(SnapshotDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const take = () => screen.getByRole('button', { name: 'Take snapshot' })
const volumes = (...volumeSnapshotStatuses: object[]) => ({ status: { volumeSnapshotStatuses } })

export const Taken: Story = {
  parameters: { app: { objects: () => [vm('web-1', volumes({ name: 'root', enabled: true })), vmi('web-1', { status: { conditions: [condition('AgentConnected')] } })] } },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByRole('dialog', { name: 'Take a snapshot of web-1' })).toBeVisible()
    await expect(screen.getByText(/The guest agent will freeze filesystems/)).toBeVisible()
    await expect(screen.getByText(/copy-on-write storage snapshots/)).toHaveTextContent('root: copy-on-write')
    const name = screen.getByLabelText('Name') as HTMLInputElement
    await expect(name.value).toMatch(/^web-1-\d{12}$/)
    await user.fill(name, 'before upgrade')
    await expect(screen.getByText(/lowercase/i)).toBeVisible()
    await expect(take()).toBeDisabled()
    await user.fill(name, 'before-upgrade')
    await user.fill(screen.getByLabelText('Description'), '  Before the kernel upgrade  ')
    twice(take())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('vm.snapshot')).toEqual([expect.objectContaining({ name: 'web-1', snapshot: 'before-upgrade', description: 'Before the kernel upgrade' })])
  },
}

/** The time stamp is what tells two snapshots apart: a long VM name is cut, not the stamp. */
export const LongName: Story = {
  args: { on: { kind: 'vm', name: `${'analytics-warehouse-'.repeat(3)}1`, namespace: 'virtual-machines' } },
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { objects: () => [stoppedVm(`${'analytics-warehouse-'.repeat(3)}1`)] } },
  async play() {
    await opened()
    const { value } = screen.getByLabelText('Name') as HTMLInputElement
    await expect(value).toMatch(/^analytics-warehouse-.*[a-z]-\d{12}$/)
    await expect(value.length).toBeLessThanOrEqual(63)
    await expect(take()).toBeEnabled()
  },
}

export const DisksThatCannot: Story = {
  parameters: {
    app: {
      objects: () => [vm('web-1', volumes({ name: 'root', enabled: false, reason: 'No VolumeSnapshotClass for local' }, { name: 'data', enabled: false })), vmi('web-1', { status: { conditions: [] } })],
      gateway: { 'cluster.discovery': () => discoveryWithout('snapshot.storage.k8s.io') },
    },
  },
  async play() {
    await opened()
    await expect(screen.getByText('No CSI snapshot support')).toBeVisible()
    await expect(screen.getByText(/No VolumeSnapshotClass for local/)).toBeVisible()
    await expect(screen.getByText(/its storage cannot take snapshots/)).toBeVisible()
    await expect(screen.getByText(/crash-consistent/)).toBeVisible()
  },
}

export const SwitchedOff: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), kubevirt({ spec: { configuration: { developerConfiguration: { featureGates: null } } } })] } },
  async play() {
    const user = await realUser()
    await opened()
    await expect(await screen.findByText('Snapshots are switched off')).toBeVisible()
    await expect(take()).toBeDisabled()
    screen.getByLabelText('Name').focus()
    await user.keyboard('{Enter}')
    await expect(calls('vm.snapshot')).toEqual([])
  },
}

/** Refused by the server for the same reason, seen by someone who may not read the setting. */
export const Refused: Story = {
  parameters: { app: { denied: ['list kubevirts'], gateway: { 'vm.snapshot': fail(403, 'Forbidden', 'admission webhook denied the request: Snapshot feature gate not enabled') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(take())
    await expect(await screen.findByRole('alert')).toHaveTextContent('An administrator can enable it')
    await expect(take()).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await waitFor(() => expect(document.getElementById('opener')).toHaveFocus())
  },
}

export const Starting: Story = {
  parameters: { app: { gateway: { 'vm.snapshot': never } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(take())
    await expect(await screen.findByRole('button', { name: 'Starting…' })).toBeDisabled()
    await user.keyboard('{Escape}')
    await expect(screen.getByRole('dialog')).toBeVisible()
    await expect(calls('vm.snapshot')).toHaveLength(1)
  },
}

export const Closed: Story = { play: closedAgain }
