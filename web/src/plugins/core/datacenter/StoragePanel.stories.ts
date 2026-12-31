import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { broken, closeDialog, screenOf, snapshotClass, storageProfile, thing, without } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { ago, DAY, merge, pvc, storageClass, usualObjects } from '@/test/fixtures/objects'
import { never } from '@/test/gateway'
import StoragePanel from './StoragePanel.vue'

const DEFAULT_VMS = { 'storageclass.kubernetes.io/is-default-class': 'true', 'storageclass.kubevirt.io/is-default-virt-class': 'true' }
const objects = () => [
  ...without('StorageClass'),
  storageClass('fast', { metadata: { annotations: DEFAULT_VMS, creationTimestamp: ago(100 * DAY) } }),
  storageClass('archive', { metadata: { creationTimestamp: ago(3 * DAY) }, reclaimPolicy: undefined, volumeBindingMode: undefined, allowVolumeExpansion: false }),
  pvc('enormous', { status: { capacity: { storage: '3Pi' } } }),
  pvc('waiting', { spec: { storageClassName: 'archive' }, status: { phase: 'Pending', capacity: null } }),
  storageProfile('fast'),
  storageProfile('archive', [{ accessModes: ['ReadWriteOnce'] }, {}]),
  storageProfile('local', []),
  snapshotClass('fast-snapshots'),
]

const meta = {
  title: 'Datacenter/StoragePanel',
  component: StoragePanel,
  render: screenOf(StoragePanel),
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    const table = within(await canvas.findByRole('region', { name: 'Storage classes' }))
    const fast = within((await table.findByRole('button', { name: /fast/ })).closest('tr')!)
    await expect(fast.getByText('yes, VMs')).toBeVisible()
    await expect(await canvas.findByText('3.0 PiB', { exact: false })).toBeVisible()
    await expect(canvas.getByText('not configured')).toBeVisible()
    await expect(canvas.getByText('Filesystem · ReadWriteOnce')).toBeVisible()
    await userEvent.click(table.getByRole('button', { name: /fast/ }))
    await expect(await screen.findByRole('dialog', { name: 'StorageClass fast' })).toBeVisible()
    await closeDialog()
  },
}

/** By age, not by the letters of "3d" and "100d". */
export const ByAge: Story = {
  async play({ canvas }) {
    const table = within(await canvas.findByRole('region', { name: 'Storage classes' }))
    await table.findByRole('button', { name: /fast/ })
    await userEvent.click(table.getByRole('button', { name: 'Age' }))
    await waitFor(() => expect(table.getAllByRole('button', { name: /^(fast|archive)/ }).map((b) => b.textContent!.trim())).toEqual(['fast', 'archive']))
  },
}

export const OpensProfilesAndSnapshotClasses: Story = {
  async play({ canvas }) {
    await userEvent.click(await within(await canvas.findByRole('region', { name: 'CDI storage profiles' })).findByRole('button', { name: 'local' }))
    await expect(await screen.findByRole('dialog', { name: 'StorageProfile local' })).toBeVisible()
    await closeDialog()
    await userEvent.click(await canvas.findByRole('button', { name: 'fast-snapshots' }))
    await expect(await screen.findByRole('dialog', { name: 'VolumeSnapshotClass fast-snapshots' })).toBeVisible()
    await closeDialog()
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => without('StorageClass', 'PersistentVolumeClaim') } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No storage classes\./)).toBeVisible()
    await expect(await canvas.findByText('No storage profiles')).toBeVisible()
    await expect(await canvas.findByText(/^No snapshot classes\./)).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch storageclasses': never, 'watch storageprofiles': never, 'watch volumesnapshotclasses': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).toHaveLength(3)
  },
}
/** A driver without snapshots, on a cluster without the disk importer. */
export const WithoutSnapshotsAndCdi: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'cluster.discovery': () => discoveryWithout('snapshot.storage.k8s.io', 'cdi.kubevirt.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No CSI snapshot support')).toBeVisible()
    await expect(canvas.queryByText('CDI storage profiles')).toBeNull()
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch volumesnapshotclasses': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the snapshot classes')).toBeVisible()
    await expect(canvas.queryByText(/^No snapshot classes/)).toBeNull()
  },
}
export const MayNotSee: Story = {
  parameters: { app: { denied: ['* storageclasses', '* storageprofiles', '* volumesnapshotclasses'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the storage classes')).toBeVisible()
    await expect(canvas.getByText('You may not see the storage profiles')).toBeVisible()
    await expect(canvas.getByText('You may not see the snapshot classes')).toBeVisible()
  },
}
/** Objects that say no more than they must: Kubernetes' own defaults are shown. */
export const Sparse: Story = {
  parameters: {
    app: {
      objects: () => [
        ...without('StorageClass'),
        thing('storage.k8s.io/v1', 'StorageClass', 'plain', undefined, { provisioner: 'local.example.com' }),
        thing('cdi.kubevirt.io/v1beta1', 'StorageProfile', 'unread', undefined),
        storageProfile('chosen', undefined, { status: { cloneStrategy: null }, spec: { cloneStrategy: 'copy' } }),
        storageProfile('snapshots', undefined, { status: { cloneStrategy: null, dataImportCronSourceFormat: 'snapshot' } }),
        pvc('unclassed', { spec: { storageClassName: null } }),
        merge(snapshotClass('usual'), { metadata: { annotations: { 'snapshot.storage.kubernetes.io/is-default-class': 'true' } } }),
      ],
    },
  },
  async play({ canvas }) {
    const plain = within((await canvas.findByRole('button', { name: /plain/ })).closest('tr')!)
    await expect(plain.getByText('Immediate')).toBeVisible()
    await expect(plain.getByText('Delete')).toBeVisible()
    const row = async (name: string) => within((await canvas.findByRole('button', { name })).closest('tr')!)
    await expect((await row('unread')).getByText('default')).toBeVisible()
    await expect((await row('unread')).getByText('not configured')).toBeVisible()
    await expect((await row('chosen')).getByText('copy')).toBeVisible()
    await expect((await row('snapshots')).getByText('snapshot')).toBeVisible()
    await expect((await row('usual')).getByText('yes')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
