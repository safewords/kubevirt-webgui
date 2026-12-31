/** Instance types, preferences and Multus networks for the wizards. */
import type { KObject } from '@/api/types'
import { ago, DAY, NAMESPACE } from './objects'

const cluster = (kind: string, name: string, spec: object, annotations: Record<string, string> = {}): KObject => ({
  apiVersion: 'instancetype.kubevirt.io/v1beta1',
  kind,
  metadata: { name, uid: `${kind.toLowerCase()}-${name}`, resourceVersion: '700', creationTimestamp: ago(60 * DAY), labels: {}, annotations },
  spec,
})

export const instanceType = (name: string, cpus: number, memory: string) => cluster('VirtualMachineClusterInstancetype', name, { cpu: { guest: cpus }, memory: { guest: memory } })
export const preference = (name: string, title?: string) => cluster('VirtualMachineClusterPreference', name, { devices: { preferredDiskBus: 'virtio' } }, title ? { 'openshift.io/display-name': title } : {})

export const network = (name: string, namespace = NAMESPACE): KObject => ({
  apiVersion: 'k8s.cni.cncf.io/v1',
  kind: 'NetworkAttachmentDefinition',
  metadata: { name, namespace, uid: `nad-${namespace}-${name}`, resourceVersion: '701', creationTimestamp: ago(60 * DAY), labels: {}, annotations: {} },
  spec: { config: JSON.stringify({ cniVersion: '0.3.1', name, type: 'bridge', bridge: 'br-lan', vlan: 20 }) },
})
