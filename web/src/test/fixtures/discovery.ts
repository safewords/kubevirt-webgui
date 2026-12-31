/** What the invented cluster serves: `cluster.discovery`, as src/cluster/discovery.rs builds it. */
import type { ApiResource, Discovery } from '@/api/types'

const ALL = ['create', 'delete', 'deletecollection', 'get', 'list', 'patch', 'update', 'watch']
/** `plural:Kind`, with a trailing `*` when it belongs to no namespace. */
const serves = (...specs: string[]): ApiResource[] =>
  specs.map((spec) => {
    const [name, kind] = spec.replace('*', '').split(':')
    return { name, kind, namespaced: !spec.endsWith('*'), verbs: ALL }
  })

export const RESOURCES: Record<string, ApiResource[]> = {
  v1: serves('nodes:Node*', 'namespaces:Namespace*', 'persistentvolumes:PersistentVolume*', 'persistentvolumeclaims:PersistentVolumeClaim', 'pods:Pod', 'services:Service', 'events:Event', 'secrets:Secret', 'configmaps:ConfigMap', 'serviceaccounts:ServiceAccount', 'resourcequotas:ResourceQuota', 'limitranges:LimitRange'),
  'apps/v1': serves('deployments:Deployment', 'daemonsets:DaemonSet'),
  'storage.k8s.io/v1': serves('storageclasses:StorageClass*', 'volumeattachments:VolumeAttachment*', 'csidrivers:CSIDriver*'),
  'networking.k8s.io/v1': serves('networkpolicies:NetworkPolicy'),
  'rbac.authorization.k8s.io/v1': serves('roles:Role', 'rolebindings:RoleBinding', 'clusterroles:ClusterRole*', 'clusterrolebindings:ClusterRoleBinding*'),
  'metrics.k8s.io/v1beta1': serves('nodes:NodeMetrics*', 'pods:PodMetrics'),
  'kubevirt.io/v1': serves('virtualmachines:VirtualMachine', 'virtualmachineinstances:VirtualMachineInstance', 'virtualmachineinstancemigrations:VirtualMachineInstanceMigration', 'kubevirts:KubeVirt'),
  'migrations.kubevirt.io/v1alpha1': serves('migrationpolicies:MigrationPolicy*'),
  'snapshot.kubevirt.io/v1beta1': serves('virtualmachinesnapshots:VirtualMachineSnapshot', 'virtualmachinerestores:VirtualMachineRestore'),
  'clone.kubevirt.io/v1beta1': serves('virtualmachineclones:VirtualMachineClone'),
  'instancetype.kubevirt.io/v1beta1': serves('virtualmachineinstancetypes:VirtualMachineInstancetype', 'virtualmachineclusterinstancetypes:VirtualMachineClusterInstancetype*', 'virtualmachinepreferences:VirtualMachinePreference', 'virtualmachineclusterpreferences:VirtualMachineClusterPreference*'),
  'cdi.kubevirt.io/v1beta1': serves('datavolumes:DataVolume', 'datasources:DataSource', 'dataimportcrons:DataImportCron', 'storageprofiles:StorageProfile*', 'cdis:CDI*', 'cdiconfigs:CDIConfig*'),
  'snapshot.storage.k8s.io/v1': serves('volumesnapshots:VolumeSnapshot', 'volumesnapshotclasses:VolumeSnapshotClass*', 'volumesnapshotcontents:VolumeSnapshotContent*'),
  'k8s.cni.cncf.io/v1': serves('network-attachment-definitions:NetworkAttachmentDefinition'),
  'atomicusb.safewords.io/v1alpha1': serves('usbdevices:UsbDevice*', 'usbdeviceclaims:UsbDeviceClaim'),
}

/** The cluster's discovery without some groups: what a smaller installation serves. */
export function discoveryWithout(...groups: string[]): Discovery {
  const resources = Object.fromEntries(Object.entries(RESOURCES).filter(([version]) => !groups.includes(version.split('/')[0])))
  return {
    serverVersion: { gitVersion: 'v1.36.2', platform: 'linux/amd64' },
    kubevirtVersion: groups.includes('kubevirt.io') ? null : { gitVersion: 'v1.9.0' },
    groups: Object.keys(resources)
      .filter((version) => version.includes('/'))
      .map((version) => {
        const [name, preferredVersion] = version.split('/')
        return { name, preferredVersion, versions: [preferredVersion] }
      }),
    resources,
  }
}

export const discovery = discoveryWithout()
