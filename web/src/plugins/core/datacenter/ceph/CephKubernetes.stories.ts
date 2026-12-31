import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { broken, thing } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { ago, DAY, HOUR, NAMESPACE, node, pvc, storageClass, usualObjects } from '@/test/fixtures/objects'
import { never } from '@/test/gateway'
import CephKubernetes from './CephKubernetes.vue'

const CLUSTER = 'f1e2d3c4-0000-4000-8000-000000000001'
const csi = (name: string, node: string, component: string, containers: object[], extra = {}) =>
  thing('v1', 'Pod', name, 'ceph-csi', { metadata: { labels: { app: 'ceph-csi-rbd', component } }, spec: { nodeName: node }, status: { phase: 'Running', containerStatuses: containers }, ...extra })
const pv = (name: string, claim: string | null, attributes: object | undefined, extra: any = {}) =>
  thing('v1', 'PersistentVolume', name, undefined, {
    spec: { accessModes: ['ReadWriteMany'], capacity: { storage: '40Gi' }, csi: { driver: 'rbd.csi.ceph.com', volumeHandle: `0001-${name}`, volumeAttributes: attributes }, ...(claim ? { claimRef: { namespace: NAMESPACE, name: claim } } : {}), ...extra.spec },
    status: { phase: 'Bound' },
  })
const attachment = (name: string, volume: string | undefined, attached: boolean, node = 'heron') => thing('storage.k8s.io/v1', 'VolumeAttachment', name, undefined, { spec: { attacher: 'rbd.csi.ceph.com', nodeName: node, source: { persistentVolumeName: volume } }, status: { attached } })
const parameters = { clusterID: CLUSTER, 'csi.storage.k8s.io/provisioner-secret-namespace': 'ceph-csi' }
const config = (json: string) => thing('v1', 'ConfigMap', 'ceph-csi-config', 'ceph-csi', { data: { 'config.json': json } })

const objects = () => [
  ...usualObjects().filter((o) => o.kind !== 'StorageClass'),
  storageClass('fast', { parameters }),
  storageClass('files', { provisioner: 'cephfs.csi.ceph.com', parameters: { pool: undefined, fsName: 'shared', clusterID: 'another' } }),
  storageClass('local', { provisioner: 'local.example.com' }),
  config(JSON.stringify([{ clusterID: CLUSTER, monitors: ['192.0.2.21:6789', '192.0.2.22:6789'] }, { clusterID: 'empty' }])),
  node('siskin', {}),
  csi('csi-rbd-a1', 'heron', 'nodeplugin', [{ ready: true, restartCount: 0 }, { ready: true, restartCount: 1, lastState: { terminated: { finishedAt: ago(20 * DAY) } } }]),
  csi('csi-rbd-b2', 'kestrel', 'nodeplugin', [{ ready: false, restartCount: 9, lastState: { terminated: { finishedAt: ago(HOUR) } } }, { ready: true }]),
  csi('csi-rbd-c3', 'plover', 'nodeplugin', []),
  thing('v1', 'Pod', 'csi-odd', 'ceph-csi', { metadata: { labels: { app: 'ceph-csi-cephfs' } } }),
  pv('pv-web', 'web-1-root', { pool: 'vm-disks', imageName: 'csi-vol-0001' }),
  pv('pv-big', 'archive-2025', { pool: 'archive' }, { spec: { capacity: { storage: '3Pi' } } }),
  pv('pv-files', 'shared-files', { fsName: 'shared', subvolumeName: 'csi-vol-0002' }, { spec: { csi: { driver: 'cephfs.csi.ceph.com', volumeHandle: 'x' } } }),
  pv('pv-loose', null, undefined, { spec: { accessModes: null, capacity: null } }),
  pv('pv-tpm', 'persistent-state-for-web-1-abcde', { pool: 'vm-disks', imageName: 'csi-vol-0003' }),
  pvc('persistent-state-for-web-1-abcde', { metadata: { labels: { 'persistent-state-for': 'web-1' } } }),
  attachment('a1', 'pv-web', true),
  attachment('a2', 'pv-web', true, 'kestrel'),
  attachment('a3', 'pv-big', false),
  attachment('a4', undefined, true),
]

const meta = {
  title: 'Datacenter/Ceph/CephKubernetes',
  component: CephKubernetes,
  render: () => ({ components: { CephKubernetes }, template: '<main><h1 class="sr-only">Ceph</h1><CephKubernetes /></main>' }),
  parameters: { app: { objects } },
} satisfies Meta<typeof CephKubernetes>
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('192.0.2.21:6789, 192.0.2.22:6789')).toBeVisible()
    await expect(await canvas.findByText(/No running Ceph node plugin on siskin/)).toBeVisible()
    await expect(canvas.getByText(/csi-rbd-b2 on kestrel: 9 restarts/)).toBeVisible()
    await expect(canvas.queryByText(/csi-rbd-a1 on heron/)).toBeNull()
    await expect(await canvas.findByText('vm-disks/csi-vol-0001')).toBeVisible()
    await expect(canvas.getByText('archive/0001-pv-big')).toBeVisible()
    await expect(canvas.getByText('0001-pv-loose')).toBeVisible()
    await expect(canvas.getByText('heron, kestrel')).toBeVisible()
    await expect(await canvas.findByText('web-1 (TPM/EFI state)')).toBeVisible()
  },
}

/** By size, not by the letters of "3Pi" and "40Gi". */
export const BySize: Story = {
  async play({ canvas }) {
    const disks = within(await canvas.findByRole('region', { name: 'Disks on Ceph' }))
    await disks.findByText('3Pi')
    await userEvent.click(disks.getByRole('button', { name: 'Size' }))
    await userEvent.click(disks.getByRole('button', { name: 'Size' }))
    await waitFor(() => expect(disks.getAllByRole('row')[1]).toHaveTextContent('3Pi'))
  },
}

/** A CephFS volume is a subvolume in a file system. */
export const CephFs: Story = {
  parameters: { app: { objects: () => [pv('pv-files', 'shared-files', { fsName: 'shared', subvolumeName: 'csi-vol-0002' }, { spec: { csi: { driver: 'cephfs.csi.ceph.com', volumeHandle: 'x', volumeAttributes: { fsName: 'shared', subvolumeName: 'csi-vol-0002' } } } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('shared/csi-vol-0002')).toBeVisible()
  },
}
export const Empty: Story = {
  parameters: { app: { objects: () => usualObjects().filter((o) => o.kind !== 'StorageClass') } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No storage class uses a Ceph CSI driver')).toBeVisible()
    await expect(await canvas.findByText(/^No ceph-csi pods visible/)).toBeVisible()
    await expect(await canvas.findByText('No persistent volumes on a Ceph driver')).toBeVisible()
  },
}
/** The driver's configuration can be anything someone typed. */
export const BrokenConfig: Story = {
  parameters: { app: { objects: () => [storageClass('fast', { parameters: { clusterID: CLUSTER, 'csi.storage.k8s.io/node-stage-secret-namespace': 'ceph-csi' } }), config('{ not json')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(CLUSTER)).toBeVisible()
  },
}
/** Volumes, pods and classes that say next to nothing about themselves. */
export const Sparse: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects().filter((o) => o.kind !== 'StorageClass'),
        thing('kubevirt.io/v1', 'VirtualMachine', 'empty', NAMESPACE),
        thing('storage.k8s.io/v1', 'StorageClass', 'bare', undefined, { provisioner: 'rbd.csi.ceph.com' }),
        config('[]'),
        thing('v1', 'Pod', 'csi-rbd-unlabelled', 'ceph-csi', { metadata: { labels: { app: 'ceph-csi-rbd' } } }),
        { ...pv('pv-new', null, {}), status: undefined },
      ],
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('bare')).toBeVisible()
    await expect(await canvas.findByText('0001-pv-new')).toBeVisible()
  },
}
export const EmptyConfig: Story = {
  parameters: { app: { objects: () => [storageClass('fast', { parameters }), thing('v1', 'ConfigMap', 'ceph-csi-config', 'ceph-csi')] } },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch storageclasses': never, 'watch pods': never, 'watch persistentvolumes': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).toHaveLength(3)
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch pods': broken, 'watch volumeattachments': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the pods of the CSI driver')).toBeVisible()
    await expect(await canvas.findByText('Could not load where the volumes are attached')).toBeVisible()
  },
}
export const MayNotSee: Story = {
  parameters: { app: { denied: ['* storageclasses', '* pods', '* persistentvolumes', '* volumeattachments'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the storage classes')).toBeVisible()
    await expect(await canvas.findByText('You may not see the volumes')).toBeVisible()
  },
}
export const NotServed: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('storage.k8s.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No storage class uses a Ceph CSI driver')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
