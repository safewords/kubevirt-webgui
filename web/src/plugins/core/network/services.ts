/** Which Services expose a VM, and where they are reached. */
import type { KObject } from '@/api/types'
import { isTrue } from '@/util/kubevirt'

/** The label virt-launcher pods carry with their VM's name. */
export const VM_NAME_LABEL = 'vm.kubevirt.io/name'

/** The VM a Service selects, if it selects exactly one by name. */
export function exposedVm(service: KObject): string | null {
  const selector = service.spec?.selector ?? {}
  return selector[VM_NAME_LABEL] ?? selector['kubevirt.io/vm'] ?? null
}

interface Port {
  port: number
  targetPort?: number | string
  protocol?: string
  nodePort?: number
}
const portsOf = (service: KObject): Port[] => service.spec?.ports ?? []

export function servicePorts(service: KObject): string {
  return portsOf(service)
    .map((p) => `${p.port}${p.targetPort !== undefined && String(p.targetPort) !== String(p.port) ? `→${p.targetPort}` : ''}/${p.protocol ?? 'TCP'}${p.nodePort ? ` (node ${p.nodePort})` : ''}`)
    .join(', ')
}

export function externalAddresses(service: KObject): string[] {
  const out: string[] = []
  for (const ingress of service.status?.loadBalancer?.ingress ?? []) out.push(ingress.ip ?? ingress.hostname)
  for (const ip of service.spec?.externalIPs ?? []) out.push(ip)
  return out.filter(Boolean)
}

/** The address to reach node ports at: a public one where a node has it. Every node answers, so one is enough. */
export function nodeAddress(nodes: KObject[]): string | undefined {
  // Every node that is up, that is; one that is not only when there is no other.
  const [node] = [...nodes].sort((a, b) => Number(isTrue(b, 'Ready')) - Number(isTrue(a, 'Ready')))
  const addresses: Array<{ type: string; address: string }> = node?.status?.addresses ?? []
  return (addresses.find((a) => a.type === 'ExternalIP') ?? addresses.find((a) => a.type === 'InternalIP'))?.address
}

/** An IPv6 address needs brackets before a port. */
const at = (host: string, port: number) => (host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`)

/** Everything a Service answers at, to copy. */
export function endpoints(service: KObject, node: string | undefined): string[] {
  const { name, namespace } = service.metadata
  const all = portsOf(service).flatMap((p) => [
    ...externalAddresses(service).map((address) => at(address, p.port)),
    ...(p.nodePort && node ? [at(node, p.nodePort)] : []),
    at(`${name}.${namespace}.svc`, p.port),
  ])
  // The same port over TCP and UDP is one address.
  return [...new Set(all)]
}
