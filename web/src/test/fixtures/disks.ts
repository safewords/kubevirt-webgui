/**
 * Images, golden images and what the server says about disks: `upload.begin`,
 * `datavolume.probe` and `datavolume.diagnose`, field for field.
 */
import type { KObject } from '@/api/types'
import { startTask, type Answer } from '../gateway'
import { ago, condition, dataVolume, DAY, HOUR, merge, NAMESPACE, pvc } from './objects'

export const GIB = 1024 ** 3
export const LIBRARY = 'images'

type Extra = Record<string, any>

/** An image in the library, with its claim. */
export const image = (name: string, type: 'iso' | 'disk', size = '3Gi', extra: Extra = {}, ns = LIBRARY): KObject[] => [
  dataVolume(name, merge({ metadata: { labels: { 'kubevirt-webgui/image-type': type } }, spec: { source: { http: { url: `https://images.example.com/${name}.${type === 'iso' ? 'iso' : 'qcow2'}` } }, storage: { resources: { requests: { storage: size } } } } }, extra), ns),
  pvc(name, { spec: { resources: { requests: { storage: size } } }, status: { capacity: { storage: size } } }, ns),
]

const cdi = (kind: string, name: string, namespace: string, rest: Extra): KObject => ({
  apiVersion: 'cdi.kubevirt.io/v1beta1',
  kind,
  metadata: { name, namespace, uid: `${kind.toLowerCase()}-${namespace}-${name}`, resourceVersion: '900', creationTimestamp: ago(30 * DAY), labels: {}, annotations: {} },
  ...rest,
})

export const dataSource = (name: string, source: Extra = { pvc: { namespace: LIBRARY, name: `${name}-current` } }, ready: 'True' | 'False' = 'True') =>
  cdi('DataSource', name, LIBRARY, { spec: { source }, status: { source, conditions: [condition('Ready', ready, ready === 'True' ? 'Ready' : 'NotFound')] } })

export const dataImportCron = (name: string, extra: Extra = {}) =>
  cdi('DataImportCron', name, LIBRARY, merge({
    spec: { schedule: '30 2 * * 1', managedDataSource: name, importsToKeep: 3, template: { spec: { source: { registry: { url: `docker://quay.io/containerdisks/${name}:latest` } } } } },
    status: { lastImportTimestamp: ago(2 * DAY + HOUR), conditions: [condition('UpToDate', 'True', 'UpToDate')] },
  }, extra))

export const storageProfile = (name: string, sets: Array<{ accessModes: string[]; volumeMode: string }>): KObject => ({
  apiVersion: 'cdi.kubevirt.io/v1beta1',
  kind: 'StorageProfile',
  metadata: { name, uid: `storageprofile-${name}`, resourceVersion: '901', creationTimestamp: ago(90 * DAY) },
  spec: {},
  status: { provisioner: 'rbd.csi.ceph.com', storageClass: name, claimPropertySets: sets },
})

/** `datavolume.probe`: what the start of the file at a URL says. */
export const probed = (format: string, fileSize: number | null, virtualSize: number | null): Answer => () => ({ fileSize, virtualSize, format })

/** `upload.begin`: a task, and the socket to send the file over. */
export const TICKET = 'c0ffee00'.repeat(8)
export const uploadBegun: Answer = ({ params }) => ({
  ...startTask('disk.upload', { kind: 'DataVolume', namespace: params.namespace, name: params.name }, `Upload ${params.fileName ?? 'image'} to ${params.namespace}/${params.name}`),
  ticket: TICKET,
  path: `/ws/upload/${TICKET}`,
})

/** `datavolume.diagnose`: nothing wrong, or CDI's pod failing over and over. */
export const healthy: Answer = () => ({ trouble: null })
export const failingImport: Answer = ({ params }) => ({
  trouble: {
    pod: `importer-prime-${params.name}`,
    node: 'kestrel',
    restarts: 4,
    message: 'Unable to connect to http data source: expected status code 200, got 404. Status: 404 Not Found',
    hint: 'The server has no file at this address. Check the URL.',
  },
})

/** A CSI snapshot of a disk. */
export const volumeSnapshot = (name: string, disk: string, extra: object = {}): KObject =>
  merge(
    {
      apiVersion: 'snapshot.storage.k8s.io/v1',
      kind: 'VolumeSnapshot',
      metadata: { name, namespace: NAMESPACE, uid: `volumesnapshot-${name}`, creationTimestamp: ago(2 * DAY) },
      spec: { source: { persistentVolumeClaimName: disk }, volumeSnapshotClassName: 'fast-snapshots' },
      status: { readyToUse: true, restoreSize: '40Gi', creationTime: ago(2 * DAY) },
    },
    extra,
  ) as KObject
export const snapshotClass = (name: string): KObject => ({ apiVersion: 'snapshot.storage.k8s.io/v1', kind: 'VolumeSnapshotClass', metadata: { name, uid: `volumesnapshotclass-${name}` }, driver: 'rbd.csi.ceph.com', deletionPolicy: 'Delete' })

/** A pod CDI runs to fill a disk. */
export const workerPod = (name: string, extra: object = {}): KObject =>
  merge({ apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: NAMESPACE, uid: `pod-${name}`, creationTimestamp: ago(HOUR), labels: { app: 'containerized-data-importer' } }, status: { phase: 'Running' } }, extra) as KObject
