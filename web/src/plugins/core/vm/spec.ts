/**
 * Reading and changing a VM's definition.
 *
 * Edits are merge patches that carry the `resourceVersion` the screen was
 * showing, so two people editing the same VM get a conflict instead of one
 * silently undoing the other. Device lists are replaced whole, which is how a
 * merge patch treats arrays anyway.
 */
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { quantity, toDnsLabel } from '@/util/format'
import { templateSpec } from '@/util/kubevirt'

export const VM_API = 'kubevirt.io/v1'

export function copy<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value))
}

/** Merge-patch the VM, failing on a concurrent change. */
export function patchVm(vm: KObject, patch: Record<string, any>) {
  return k8s.patch(
    { apiVersion: VM_API, resource: 'virtualmachines', namespace: vm.metadata.namespace, name: vm.metadata.name },
    { ...patch, metadata: { ...(patch.metadata ?? {}), resourceVersion: vm.metadata.resourceVersion } },
    'merge',
  )
}

export function disksOf(spec: any): any[] {
  return spec?.domain?.devices?.disks ?? []
}

export function volumesOf(spec: any): any[] {
  return spec?.volumes ?? []
}

export function interfacesOf(spec: any): any[] {
  return spec?.domain?.devices?.interfaces ?? []
}

export function networksOf(spec: any): any[] {
  return spec?.networks ?? []
}

export type DiskType = 'disk' | 'cdrom' | 'lun'

export function diskType(disk: any): DiskType {
  if (disk?.cdrom) return 'cdrom'
  if (disk?.lun) return 'lun'
  return 'disk'
}

/** The bus for a new CD/DVD drive: arm64 machines have no SATA. */
export function cdromBus(spec: any): 'sata' | 'scsi' {
  return spec?.architecture === 'arm64' ? 'scsi' : 'sata'
}

export function diskBus(disk: any): string {
  return disk?.[diskType(disk)]?.bus ?? (diskType(disk) === 'cdrom' ? 'sata' : 'virtio')
}

export interface VolumeInfo {
  type: string
  label: string
  /** The PVC holding the data, for DataVolume and PVC volumes. */
  claim?: string
  dataVolume?: boolean
  detail?: string
}

export function volumeInfo(volume: any): VolumeInfo {
  if (!volume) return { type: 'missing', label: 'no volume' }
  if (volume.dataVolume) return { type: 'dataVolume', label: 'DataVolume', claim: volume.dataVolume.name, dataVolume: true }
  if (volume.persistentVolumeClaim) return { type: 'persistentVolumeClaim', label: 'PVC', claim: volume.persistentVolumeClaim.claimName }
  if (volume.containerDisk) return { type: 'containerDisk', label: 'Container disk', detail: volume.containerDisk.image }
  if (volume.cloudInitNoCloud) return { type: 'cloudInitNoCloud', label: 'Cloud-init (NoCloud)' }
  if (volume.cloudInitConfigDrive) return { type: 'cloudInitConfigDrive', label: 'Cloud-init (ConfigDrive)' }
  if (volume.emptyDisk) return { type: 'emptyDisk', label: 'Empty disk (ephemeral)', detail: volume.emptyDisk.capacity }
  if (volume.ephemeral) return { type: 'ephemeral', label: 'Ephemeral PVC', claim: volume.ephemeral.persistentVolumeClaim?.claimName }
  if (volume.hostDisk) return { type: 'hostDisk', label: 'Host disk', detail: volume.hostDisk.path }
  if (volume.configMap) return { type: 'configMap', label: 'ConfigMap', detail: volume.configMap.name }
  if (volume.secret) return { type: 'secret', label: 'Secret', detail: volume.secret.secretName }
  if (volume.serviceAccount) return { type: 'serviceAccount', label: 'ServiceAccount', detail: volume.serviceAccount.serviceAccountName }
  if (volume.sysprep) return { type: 'sysprep', label: 'Sysprep' }
  if (volume.downwardMetrics) return { type: 'downwardMetrics', label: 'Downward metrics' }
  if (volume.memoryDump) return { type: 'memoryDump', label: 'Memory dump', claim: volume.memoryDump.claimName }
  const key = Object.keys(volume).find((k) => k !== 'name')
  return { type: key ?? 'unknown', label: key ?? 'unknown' }
}

export function interfaceBinding(iface: any): string {
  for (const key of ['masquerade', 'bridge', 'sriov', 'passt', 'slirp', 'macvtap']) if (iface?.[key]) return key
  if (iface?.binding?.name) return `plugin: ${iface.binding.name}`
  return 'default'
}

export function networkLabel(network: any): string {
  if (!network) return 'no network'
  if (network.pod) return 'pod network'
  if (network.multus) return `Multus ${network.multus.networkName}${network.multus.default ? ' (default)' : ''}`
  return Object.keys(network).find((k) => k !== 'name') ?? 'unknown'
}

/** `prefix-suffix` as a valid name, the prefix cut short when it has to be. */
export function joinedName(prefix: string, suffix: string): string {
  return `${toDnsLabel(prefix).slice(0, Math.max(0, 62 - suffix.length)).replace(/-+$/, '')}-${suffix}`
}

/** The next free name like `disk1`, `disk2`, … among `taken`. */
export function nextName(prefix: string, taken: string[]): string {
  for (let i = 0; ; i++) {
    const name = `${prefix}${i}`
    if (!taken.includes(name)) return name
  }
}

const SIZE = /^\d+(\.\d+)?(Ki|Mi|Gi|Ti|Pi|k|M|G|T|P)?$/

/** Memory, or a disk. `4` would be four bytes, so it is asked about rather than taken. */
export function validSize(value: string): string | null {
  const size = value.trim()
  if (!SIZE.test(size)) return 'Use a number with a unit, e.g. 2Gi or 512Mi'
  if (quantity(size) >= 1024 ** 2) return null
  return /^\d+$/.test(size) && Number(size) ? `That is ${size} bytes. Add a unit, e.g. ${size}Gi` : 'Too small'
}

/** Processor time: `2`, `0.5` or `500m`. */
export function validCpu(value: string): string | null {
  return /^\d+(\.\d+)?m?$/.test(value.trim()) && quantity(value) > 0 ? null : 'Use a number of CPUs, e.g. 2 or 500m'
}

/** A count someone typed: whole, and within what the setting takes. */
export function validWhole(value: number | '', min: number, max = Infinity): string | null {
  if (Number.isInteger(value) && Number(value) >= min && Number(value) <= max) return null
  return `Use a whole number, ${max === Infinity ? `${min} or more` : `from ${min} to ${max}`}`
}

/** Which other device has a place in the boot order. KubeVirt refuses a second one. */
export function bootPlaceTaken(spec: any, order: number, except?: string): string | null {
  const other = [...disksOf(spec).filter((d) => d.name !== except), ...interfacesOf(spec)].find((d) => d.bootOrder === order)
  return other ? `${other.name} has that place already` : null
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/

export function validName(value: string): string | null {
  if (!value) return 'A name is required'
  if (value.length > 63 || !DNS_LABEL.test(value)) return 'Lowercase letters, digits and dashes; start and end with a letter or digit'
  return null
}

export const MAC = /^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/

const devicesOf = (object: KObject | null | undefined) => templateSpec(object).domain?.devices
/** A VM, or an instance, has both unless it says it does not. */
export const hasScreen = (object: KObject | null | undefined) => devicesOf(object)?.autoattachGraphicsDevice !== false
export const hasSerial = (object: KObject | null | undefined) => devicesOf(object)?.autoattachSerialConsole !== false
