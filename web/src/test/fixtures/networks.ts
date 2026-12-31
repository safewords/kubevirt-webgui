/**
 * Services in front of machines, Multus networks, and a machine on one of them
 * with what the node agent reports about it (src/netagent/mod.rs).
 */
import type { KObject } from '@/api/types'
import { DAY, MINUTE, NAMESPACE, ago, machineSpec, merge, usualObjects, vm, vmi } from './objects'

type Extra = Record<string, any>

const object = (apiVersion: string, kind: string, name: string, namespace: string, rest: Extra, extra: Extra): KObject =>
  merge({ apiVersion, kind, metadata: { name, namespace, uid: `${kind.toLowerCase()}-${namespace}-${name}`, resourceVersion: '4200', creationTimestamp: ago(9 * DAY), labels: {}, annotations: {} }, ...rest }, extra)

export const service = (name: string, exposes: string, ports: Extra[] = [{ name: 'ssh', port: 22, targetPort: 22, protocol: 'TCP' }], extra: Extra = {}, ns = NAMESPACE) =>
  object('v1', 'Service', name, ns, { spec: { type: 'ClusterIP', clusterIP: '10.43.0.20', selector: { 'vm.kubevirt.io/name': exposes }, ports }, status: { loadBalancer: {} } }, extra)

export const networkAttachment = (name: string, config: unknown, extra: Extra = {}, ns = NAMESPACE) =>
  object('k8s.cni.cncf.io/v1', 'NetworkAttachmentDefinition', name, ns, { spec: { config: typeof config === 'string' ? config : JSON.stringify(config) } }, extra)

export const lanBridge = (ns = NAMESPACE) => networkAttachment('lan', { cniVersion: '0.3.1', type: 'bridge', bridge: 'br0', vlan: 40 }, {}, ns)

/** The usual machine, moved from the pod network to these ones. */
const on = (name: string, networks: Array<{ name: string; networkName: string }>) =>
  merge(machineSpec(name), {
    domain: { devices: { interfaces: networks.map((n) => ({ name: n.name, model: 'virtio', bridge: {} })), autoattachPodInterface: false } },
    networks: networks.map((n) => ({ name: n.name, multus: { networkName: n.networkName } })),
  })
const LAN = [{ name: 'lan', networkName: 'lan' }]

export const bridgedVm = (name: string, extra: Extra = {}, networks = LAN) => vm(name, merge({ spec: { template: { spec: on(name, networks) } } }, extra))
export const bridgedVmi = (name: string, extra: Extra = {}, networks = LAN) =>
  vmi(name, merge({ spec: on(name, networks), status: { interfaces: networks.map((n, i) => ({ name: n.name, interfaceName: `eth${i}`, mac: `02:00:00:00:10:0${i}`, ipAddress: `192.0.2.12${i}`, ipAddresses: [`192.0.2.12${i}`, `2001:db8:40::${i}`], infoSource: 'domain, guest-agent' })) } }, extra))

export const NAT = 'kubevirt-webgui/offsubnet-nat'
export const NAT_STATUS = 'kubevirt-webgui/offsubnet-nat-status'
/** As the GUI writes it. */
export const natSetting = '- interface: lan\n  clients: [10.1.0.0/24, 10.2.0.0/24]\n  guestIP: auto\n  snatTo: 192.0.2.1\n  gatewayMAC: auto\n'
/** As the agent writes it. It always lists the interfaces; there are none when it could not even start. */
export const natStatus = (interfaces: Extra[], extra: Extra = {}) => JSON.stringify({ state: interfaces[0]?.state ?? 'Failed', message: '', interfaces, node: 'heron', updated: ago(MINUTE), ...extra })
export const applied = (extra: Extra = {}) => ({ interface: 'lan', state: 'Applied', message: '', bridge: 'k6t-0a1b2c3d4e5', guestIP: '192.0.2.120', snatTo: '192.0.2.1', gatewayMAC: '02:00:00:00:00:fe', clients: ['10.1.0.0/24', '10.2.0.0/24'], packets: 12, ...extra })

/** The usual cluster with a VLAN, a machine on it, and some machines that can be reached. */
export const networkObjects = () => [
  ...usualObjects(),
  lanBridge(),
  bridgedVm('scada'),
  bridgedVmi('scada'),
  service('web-1-http', 'web-1', [{ name: 'http', port: 80, targetPort: 8080, protocol: 'TCP', nodePort: 30080 }, { name: 'https', port: 443, targetPort: 443, protocol: 'TCP', nodePort: 30443 }], { spec: { type: 'LoadBalancer', clusterIP: '10.43.0.21' }, status: { loadBalancer: { ingress: [{ ip: '198.51.100.7' }] } } }),
  service('web-1-ssh', 'web-1', undefined, { metadata: { creationTimestamp: ago(2 * DAY) } }),
  service('kubernetes', 'none', [{ name: 'https', port: 443, targetPort: 6443 }], { spec: { selector: null } }, 'default'),
]
