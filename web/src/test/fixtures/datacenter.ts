/** What only the datacenter screens show: migrations, policies, instance types, storage profiles, permissions. */
import { defineComponent, h, type Component } from 'vue'
import { useRouter, type Router } from 'vue-router'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import type { KObject } from '@/api/types'
import type { Answer } from '../gateway'
import { panel } from '../story'
import { ago, DAY, HOUR, merge, MINUTE, NAMESPACE, usualObjects } from './objects'

type Extra = Record<string, any>

/** An object of any kind, for those objects.ts has no builder for. */
export const thing = (apiVersion: string, kind: string, name: string, namespace: string | undefined, rest: Extra = {}): KObject =>
  merge({ apiVersion, kind, metadata: { name, ...(namespace ? { namespace } : {}), uid: `${kind}-${namespace ?? ''}-${name}`, resourceVersion: '1', creationTimestamp: ago(12 * DAY), labels: {}, annotations: {} } }, rest)

/** The usual cluster without some kinds. */
export const without = (...kinds: string[]) => usualObjects().filter((o) => !kinds.includes(o.kind!))

export const migration = (name: string, vm: string, phase: string | undefined, extra: Extra = {}, ns = NAMESPACE) =>
  thing('kubevirt.io/v1', 'VirtualMachineInstanceMigration', name, ns, merge({ metadata: { creationTimestamp: ago(3 * MINUTE) }, spec: { vmiName: vm }, status: { phase } }, extra))

export const migrations = () => [
  migration('kubevirt-migrate-1', 'web-1', 'Running', { status: { migrationState: { startTimestamp: ago(90_000), sourceNode: 'heron', targetNode: 'kestrel' } } }),
  migration('kubevirt-migrate-2', 'database', 'Succeeded', { metadata: { creationTimestamp: ago(2 * HOUR) }, status: { migrationState: { startTimestamp: ago(2 * HOUR), endTimestamp: ago(2 * HOUR - 95_000), sourceNode: 'plover', targetNode: 'kestrel' } } }),
  migration('kubevirt-migrate-3', 'windows-lab', 'Failed', { metadata: { creationTimestamp: ago(4 * HOUR) }, status: { phaseTransitionTimestamps: [{ phase: 'Failed', phaseTransitionTimestamp: ago(4 * HOUR - 30_000) }], migrationState: { failureReason: 'The target pod could not be scheduled: no node has 16 GiB of memory left for it.' } } }, 'lab'),
]

export const policy = (name: string, extra: Extra = {}) => thing('migrations.kubevirt.io/v1alpha1', 'MigrationPolicy', name, undefined, extra)

export const instanceType = (name: string, extra: Extra = {}, ns?: string) =>
  thing('instancetype.kubevirt.io/v1beta1', ns ? 'VirtualMachineInstancetype' : 'VirtualMachineClusterInstancetype', name, ns, merge({ spec: { cpu: { guest: 2 }, memory: { guest: '4Gi' } } }, extra))

export const preference = (name: string, extra: Extra = {}, ns?: string) =>
  thing('instancetype.kubevirt.io/v1beta1', ns ? 'VirtualMachinePreference' : 'VirtualMachineClusterPreference', name, ns, merge({ spec: { devices: { preferredDiskBus: 'virtio', preferredInterfaceModel: 'virtio' } } }, extra))

export const storageProfile = (name: string, sets: Array<{ accessModes?: string[]; volumeMode?: string }> = [{ accessModes: ['ReadWriteMany'], volumeMode: 'Block' }], extra: Extra = {}) =>
  thing('cdi.kubevirt.io/v1beta1', 'StorageProfile', name, undefined, merge({ status: { storageClass: name, provisioner: 'rbd.csi.ceph.com', cloneStrategy: 'csi-clone', dataImportCronSourceFormat: 'snapshot', claimPropertySets: sets } }, extra))

export const snapshotClass = (name: string) => thing('snapshot.storage.k8s.io/v1', 'VolumeSnapshotClass', name, undefined, { driver: 'rbd.csi.ceph.com', deletionPolicy: 'Delete' })

export const roleBinding = (name: string, role: string, subjects: Array<{ kind: string; name: string; namespace?: string }>, ns?: string, roleKind = 'ClusterRole') =>
  thing('rbac.authorization.k8s.io/v1', ns ? 'RoleBinding' : 'ClusterRoleBinding', name, ns, { roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: roleKind, name: role }, subjects })

export const serviceAccount = (name: string, ns = NAMESPACE) => thing('v1', 'ServiceAccount', name, ns)

/** `metrics.nodes`: what metrics-server measured, by node. */
export const nodeUsage =
  (nodes: Record<string, { cpu: number; memory: number }>): Answer =>
  ({ emit }) =>
    emit({ type: 'nodes', nodes: Object.fromEntries(Object.entries(nodes).map(([name, used]) => [name, { ...used, ts: ago(15_000) }])) })

export const busy = nodeUsage({ heron: { cpu: 8, memory: 63 * 1024 ** 3 }, kestrel: { cpu: 25.6, memory: 120 * 1024 ** 3 }, plover: { cpu: 0.4, memory: 6 * 1024 ** 3 } })

/** A cluster without metrics-server, as src/extensions/core.rs says it. */
export const noMetrics: Answer = ({ emit }) => emit({ type: 'error', error: { code: 'NotFound', status: 404, message: 'the server could not find the requested resource (metrics.k8s.io/v1beta1)' } })

/** `access.rules`: a SelfSubjectRulesReview's status. */
export const accessRules = (extra: Extra = {}) => ({
  resourceRules: [
    { verbs: ['*'], apiGroups: ['kubevirt.io'], resources: ['virtualmachines', 'virtualmachineinstances'] },
    { verbs: ['get', 'list', 'watch'], apiGroups: [''], resources: ['persistentvolumeclaims', 'events'] },
    { verbs: ['get'], apiGroups: [''], resources: ['secrets'], resourceNames: ['web-1-cloudinit'] },
    { verbs: ['create'], apiGroups: ['authorization.k8s.io'], resources: ['selfsubjectaccessreviews', 'selfsubjectrulesreviews'] },
  ],
  nonResourceRules: [{ verbs: ['get'], nonResourceURLs: ['/healthz', '/version'] }],
  incomplete: false,
  ...extra,
})

let router: Router
/** Where the person is after a click: the address, without the server. */
export const address = () => router.currentRoute.value.fullPath

/** `render` for a screen of the datacenter. `address()` then says where a click led. */
export const screenOf = (component: Component) => (args: Record<string, unknown>) => {
  const Screen = panel(component, { kind: 'datacenter' })(args)
  return defineComponent({
    setup() {
      router = useRouter()
      return () => h(Screen)
    },
  })
}

/** A watch or another stream the server ends at once: `fail()` is for single calls. */
export const refused = (status: number, code: string, message: string): Answer => ({ end }) => end({ status, code, message })
export const broken = refused(500, 'InternalError', 'etcdserver: request timed out')

/** Close the open dialog with the cross in its corner. */
export async function closeDialog() {
  await userEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
  await waitFor(() => {
    if (screen.queryByRole('dialog')) throw new Error('the dialog is still open')
  })
}

/** A message that fades in, such as a toast. */
export const says = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeVisible())

/** Click a button once it can be: many wait for the answer to "may I?". */
export async function press(name: string | RegExp) {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name }))
}
