import { ref } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { contextOf, panel } from '@/test/story'
import { calls, gatewaySettled, never } from '@/test/gateway'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { snapshotClass, volumeSnapshot } from '@/test/fixtures/disks'
import { NAMESPACE, pvc, usualObjects } from '@/test/fixtures/objects'
import DiskSnapshots from './DiskSnapshots.vue'

const LONG = `${'a'.repeat(50)}-root`
const objects = () => [
  ...usualObjects(),
  snapshotClass('fast-snapshots'),
  pvc(LONG),
  volumeSnapshot('before-change', 'web-1-root'),
  volumeSnapshot('in-progress', 'web-1-root', { spec: { volumeSnapshotClassName: null }, status: null }),
  volumeSnapshot('broken', 'web-1-root', { status: { readyToUse: false, restoreSize: null, error: { message: 'the driver could not reach the pool' } } }),
  volumeSnapshot('of-another-disk', 'database-root'),
  volumeSnapshot('larger', LONG, { status: { restoreSize: '50Gi' } }),
]
const meta = {
  title: 'Disk/DiskSnapshots',
  component: DiskSnapshots,
  render: panel(DiskSnapshots, { kind: 'disk', name: 'web-1-root', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta<typeof DiskSnapshots>
export default meta
type Story = StoryObj<any>

const name = () => screen.getByLabelText<HTMLInputElement>('Snapshot name')
const take = () => screen.getByRole('button', { name: 'Take snapshot' })
const row = (of: string) => screen.findByRole('row', { name: new RegExp(`^${of} `) })
const answer = async (title: string, button: string) => userEvent.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: button }))

export const Default: Story = {
  async play() {
    await expect(await row('before-change')).toHaveTextContent('40.0 GiB')
    await expect(await row('broken')).toHaveTextContent('error: the driver could not reach the pool')
    await expect(await row('in-progress')).toHaveTextContent('default')
    await expect(screen.queryByText('of-another-disk')).toBeNull()
    await expect(screen.getByRole('button', { name: 'Restore to new disk from in-progress' })).toBeDisabled()
    await expect(name().value).toMatch(/^web-1-root-snap-[a-z0-9]{4}$/)
  },
}
export const Take: Story = {
  async play() {
    await waitFor(() => expect(take()).toBeEnabled())
    await userEvent.clear(name())
    await expect(name()).toHaveAccessibleDescription(/Lowercase letters/)
    await expect(take()).toBeDisabled()
    await userEvent.type(name(), 'before-change')
    await expect(name()).toHaveAccessibleDescription('A snapshot named before-change already exists.')
    await userEvent.type(name(), '-2')
    await userEvent.click(take())
    await answer('Take snapshot', 'Cancel')
    await expect(calls('resource.create')).toEqual([])
    await userEvent.click(take())
    await answer('Take snapshot', 'Take snapshot')
    await expect(await row('before-change-2')).toBeVisible()
    await expect(calls('resource.create')[0].body).toEqual({ apiVersion: 'snapshot.storage.k8s.io/v1', kind: 'VolumeSnapshot', metadata: { name: 'before-change-2', namespace: NAMESPACE }, spec: { source: { persistentVolumeClaimName: 'web-1-root' } } })
    await waitFor(() => expect(name().value).toMatch(/^web-1-root-snap-/))
    await userEvent.selectOptions(screen.getByLabelText('Snapshot class'), 'fast-snapshots')
    await userEvent.click(take())
    await answer('Take snapshot', 'Take snapshot')
    await waitFor(() => expect(calls('resource.create')[1].body.spec.volumeSnapshotClassName).toBe('fast-snapshots'))
  },
}
/** What was typed is still there after a refusal. */
export const TakeRefused: Story = {
  parameters: { app: { gateway: { 'resource.create': () => Promise.reject({ status: 403, code: 'Forbidden', message: 'exceeded quota: snapshots' }) } } },
  async play() {
    await waitFor(() => expect(take()).toBeEnabled())
    await userEvent.clear(name())
    await userEvent.type(name(), 'before-upgrade')
    await userEvent.click(take())
    await answer('Take snapshot', 'Take snapshot')
    await expect(await screen.findByText('exceeded quota: snapshots')).toBeInTheDocument()
    await expect(name()).toHaveValue('before-upgrade')
  },
}
/** Long names keep what tells them apart, and a second restore gets a name of its own. */
export const Restore: Story = {
  args: { on: { kind: 'disk', name: LONG, namespace: NAMESPACE } },
  async play() {
    const restore = async () => userEvent.click(await screen.findByRole('button', { name: 'Restore to new disk from larger' }))
    await expect(name().value).toMatch(/^a{50}-ro-snap-[a-z0-9]{4}$/)
    await restore()
    await answer('Restore to a new disk', 'Cancel')
    await restore()
    await answer('Restore to a new disk', 'Restore')
    await waitFor(() => expect(calls('datavolume.create')).toHaveLength(1))
    const { body } = calls('datavolume.create')[0]
    await expect(body.metadata.name).toMatch(/^a{50}-root-fr-[a-z0-9]{4}$/)
    await expect(body.spec).toEqual({ source: { snapshot: { namespace: NAMESPACE, name: 'larger' } }, storage: { resources: { requests: { storage: '50Gi' } }, storageClassName: 'fast', volumeMode: 'Block' } })
    await expect(await screen.findByRole('dialog', { name: /^Task viewer/ })).toBeVisible()
  },
}
export const RestoreTwice: Story = {
  parameters: { app: { objects: () => [...objects(), pvc('web-1-root-from-before-change')] } },
  async play() {
    await gatewaySettled()
    await userEvent.click(await screen.findByRole('button', { name: 'Restore to new disk from before-change' }))
    await answer('Restore to a new disk', 'Restore')
    await waitFor(() => expect(calls('datavolume.create')[0].body.metadata.name).toMatch(/^web-1-root-from-before-change-[a-z0-9]{4}$/))
  },
}
export const RestoreFails: Story = {
  parameters: { app: { gateway: { 'datavolume.create': () => Promise.reject({ status: 403, code: 'Forbidden', message: 'you may not create DataVolumes here' }) } } },
  async play() {
    await userEvent.click(await screen.findByRole('button', { name: 'Restore to new disk from before-change' }))
    await answer('Restore to a new disk', 'Restore')
    await expect(await screen.findByText('you may not create DataVolumes here')).toBeInTheDocument()
    await expect(calls('datavolume.create')[0].body.metadata.name).toBe('web-1-root-from-before-change')
  },
}
export const PlainClaim: Story = {
  parameters: { app: { objects: () => [...objects().filter((o) => !(o.kind === 'PersistentVolumeClaim' && o.metadata.name === 'web-1-root')), pvc('web-1-root', { spec: { storageClassName: null, volumeMode: null } })] } },
  async play() {
    await userEvent.click(await screen.findByRole('button', { name: 'Restore to new disk from before-change' }))
    await answer('Restore to a new disk', 'Restore')
    await waitFor(() => expect(calls('datavolume.create')[0].body.spec.storage).toEqual({ resources: { requests: { storage: '40Gi' } } }))
  },
}
export const Delete: Story = {
  async play() {
    const button = await screen.findByRole('button', { name: 'Delete before-change' })
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    await answer('Delete snapshot', 'Cancel')
    await expect(calls('resource.delete')).toEqual([])
    await userEvent.click(button)
    await answer('Delete snapshot', 'Delete')
    await waitFor(() => expect(screen.queryByRole('row', { name: /^before-change / })).toBeNull())
  },
}
/** On to another disk: the suggested name goes with it. */
const on = ref('web-1-root')
export const AnotherDisk: Story = {
  render: () => ({ components: { DiskSnapshots }, setup: () => ({ on, contextOf, NAMESPACE }), template: `<h1 class="sr-only">Disk</h1><DiskSnapshots :ctx="contextOf({ kind: 'disk', name: on, namespace: NAMESPACE })" />` }),
  async play() {
    on.value = 'web-1-root'
    await waitFor(() => expect(name().value).toMatch(/^web-1-root-snap/))
    on.value = 'database-root'
    await waitFor(() => expect(name().value).toMatch(/^database-root-snap/))
  },
}
export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  play: async () => expect(await screen.findByText('No snapshots of this disk')).toBeVisible(),
}
export const Loading: Story = { parameters: { app: { gateway: { 'watch volumesnapshots': never } } } }
export const NoSnapshotsInThisCluster: Story = { parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('snapshot.storage.k8s.io') } } } }
export const NoPermission: Story = {
  parameters: { app: { objects, denied: ['list volumesnapshots', 'create volumesnapshots'] } },
  async play() {
    await expect(await screen.findByText('You may not see the snapshots')).toBeVisible()
    await expect(take()).toBeDisabled()
  },
}
export const MayNotDelete: Story = {
  parameters: { app: { objects, denied: ['delete volumesnapshots'] } },
  play: async () => expect(await screen.findByRole('button', { name: 'Delete before-change' })).toBeDisabled(),
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, play: async () => void (await row('before-change')) }
