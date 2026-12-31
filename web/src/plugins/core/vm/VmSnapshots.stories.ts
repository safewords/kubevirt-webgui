import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { ago, DAY, HOUR, kubevirt, NAMESPACE, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { restore, snapshot } from '@/test/fixtures/machines'
import { calls, fail, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmSnapshots from './VmSnapshots.vue'

const meta = {
  title: 'Virtual machine/VmSnapshots',
  component: VmSnapshots as never,
  render: panel(VmSnapshots, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const upgrade = snapshot('before-upgrade', { status: { readyToUse: true, creationTime: ago(2 * DAY), indications: ['Online', 'GuestAgent'], snapshotVolumes: { includedVolumes: ['root'] } } }, ago(2 * DAY))
upgrade.metadata.annotations = { 'kubevirt-webgui/description': 'Before the kernel upgrade' }
const all = () => [
  upgrade,
  snapshot('nightly', { status: { phase: 'Failed', error: { message: 'the storage ran out of room' } } }, ago(DAY)),
  snapshot('stuck', { status: { phase: 'Failed' } }, ago(DAY + HOUR)),
  snapshot('half-way', { status: { phase: 'InProgress' } }, ago(2 * HOUR)),
  snapshot('new', { spec: { source: { name: 'web-1' } }, status: null }, ago(HOUR)),
  snapshot('of-another', { spec: { source: { kind: 'VirtualMachine', name: 'database' } } }),
]
const row = (canvas: any, name: string) => canvas.findByRole('button', { name })
const button = (canvas: any, name: string) => canvas.getByRole('button', { name })
/** What may be done is known a moment after the page is there. */
const press = async (canvas: any, name: string) => {
  await waitFor(() => expect(button(canvas, name)).toBeEnabled())
  await userEvent.click(button(canvas, name))
}
const answer = async (title: string, name: string) => {
  const asked = await screen.findByRole('dialog', { name: title })
  await userEvent.click(within(asked).getByRole('button', { name }))
}

export const Stopped: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), ...all(), restore('before-upgrade-restore-1', {}, ago(HOUR)), restore('older', { status: { complete: true, restoreTime: ago(DAY) } }), restore('broken', { status: { complete: false, conditions: [{ type: 'Failure', status: 'True', reason: 'the volume is in use' }] } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('the storage ran out of room')).toBeVisible()
    await expect(canvas.queryByText('of-another')).toBeNull()
    await expect(canvas.getByText('the volume is in use')).toBeVisible()
    await userEvent.click(await row(canvas, 'nightly'))
    await expect(await canvas.findByText('nightly is not ready to go back to.')).toBeVisible()
    // A double-click goes no further than the button does.
    await userEvent.dblClick(await row(canvas, 'nightly'))
    await expect(button(canvas, 'Rollback')).toBeDisabled()
    await userEvent.click(await row(canvas, 'before-upgrade'))
    await press(canvas, 'Rollback')
    await answer('Rollback web-1 to before-upgrade', 'Cancel')
    await expect(calls('vm.restore')).toEqual([])
    await userEvent.dblClick(await row(canvas, 'before-upgrade'))
    await answer('Rollback web-1 to before-upgrade', 'Rollback')
    await waitFor(() => expect(calls('vm.restore')).toEqual([expect.objectContaining({ name: 'web-1', snapshot: 'before-upgrade' })]))
  },
}

export const Running: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { objects: () => [vm('web-1'), vmi('web-1'), ...all()] } },
  async play({ canvas }) {
    await userEvent.dblClick(await row(canvas, 'before-upgrade'))
    await expect(await canvas.findByText('Stop web-1 first to roll it back.')).toBeVisible()
    await expect(screen.queryByRole('dialog')).toBeNull()
    await press(canvas, 'Take snapshot')
    await expect(await screen.findByRole('dialog', { name: 'Take a snapshot of web-1' })).toBeVisible()
  },
}

export const RollingBack: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), ...all(), restore('going', { status: { complete: false } })] } },
  async play({ canvas }) {
    await userEvent.click(await row(canvas, 'before-upgrade'))
    await expect(await canvas.findByText('web-1 is being rolled back already.')).toBeVisible()
    await expect(button(canvas, 'Rollback')).toBeDisabled()
  },
}

/** The first removal is refused: the snapshot stays chosen, to try again. */
export const Removed: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), ...all()], gateway: { 'resource.delete': (request: any) => (calls('resource.delete').length === 1 ? (fail(409, 'Conflict', 'a restore is using it') as any)(request) : theCluster().delete(request.params)) } } },
  async play({ canvas }) {
    await userEvent.click(await row(canvas, 'before-upgrade'))
    await press(canvas, 'Remove')
    await answer('Remove snapshot before-upgrade', 'Cancel')
    await expect(calls('resource.delete')).toEqual([])
    await press(canvas, 'Remove')
    await answer('Remove snapshot before-upgrade', 'Remove')
    await waitFor(() => expect(screen.getByText(/a restore is using it/)).toBeVisible())
    await press(canvas, 'Remove')
    await answer('Remove snapshot before-upgrade', 'Remove')
    await waitFor(() => expect(canvas.queryByText('before-upgrade')).toBeNull())
    await expect(button(canvas, 'Remove')).toBeDisabled()
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No snapshots. Take one before risky changes.')).toBeVisible()
  },
}

/** Allowed to look, not to do. */
export const ReadOnly: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), ...all()], denied: ['create virtualmachinesnapshots', 'delete virtualmachinesnapshots', 'create virtualmachinerestores'] } },
  async play({ canvas }) {
    await userEvent.click(await row(canvas, 'before-upgrade'))
    for (const name of ['Take snapshot', 'Rollback', 'Remove']) await expect(button(canvas, name)).toBeDisabled()
  },
}

export const NotLoaded: Story = {
  parameters: {
    app: {
      gateway: {
        'watch virtualmachinesnapshots': ({ end }: any) => end({ code: 'Forbidden', message: 'virtualmachinesnapshots is forbidden', status: 403 }),
        'watch virtualmachinerestores': ({ end }: any) => end({ code: 'Internal', message: 'etcd is not answering', status: 500 }),
      },
    },
  },
  async play({ canvas, step }) {
    await expect(await canvas.findByText('You may not see the snapshots')).toBeVisible()
    await expect(canvas.getByText('Could not load the rollback history')).toBeVisible()
    await expect(canvas.queryByText(/No snapshots/)).toBeNull()
    await step('Both can be tried again', async () => {
      for (const again of canvas.getAllByRole('button', { name: 'Try again' })) await userEvent.click(again)
      await expect(await canvas.findByText('Could not load the rollback history')).toBeVisible()
    })
  },
}

export const SwitchedOff: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1'), kubevirt({ spec: { configuration: { developerConfiguration: { featureGates: [] } } } }), ...all()] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Snapshots are switched off')).toBeVisible()
    await userEvent.dblClick(await row(canvas, 'before-upgrade'))
    await expect(button(canvas, 'Rollback')).toBeDisabled()
    await expect(button(canvas, 'Take snapshot')).toBeDisabled()
  },
}

export const NotServed: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('snapshot.kubevirt.io', 'snapshot.storage.k8s.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('This cluster has no VM snapshots')).toBeVisible()
    await expect(canvas.getByText('Disk snapshots are unavailable')).toBeVisible()
    await expect(canvas.queryByText('Loading…')).toBeNull()
  },
}
