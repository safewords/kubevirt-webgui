/** NetworkPolicies as a firewall lists them: which pods a rule is about, in words, and whether a VM is one of them. */
import type { KObject } from '@/api/types'

type Labels = Record<string, string>
export interface Selector {
  matchLabels?: Labels
  matchExpressions?: Array<{ key: string; operator: string; values?: string[] }>
}

/** Whether a selector picks something with these labels. An empty selector picks everything. */
export function selects(selector: Selector | undefined, labels: Labels): boolean {
  return (
    Object.entries(selector?.matchLabels ?? {}).every(([key, value]) => labels[key] === value) &&
    (selector?.matchExpressions ?? []).every(({ key, operator, values = [] }) => {
      if (operator === 'Exists') return key in labels
      if (operator === 'DoesNotExist') return !(key in labels)
      return values.includes(labels[key]) === (operator === 'In')
    })
  )
}

/** The labels of the pod a VM runs in: those of its template, and those KubeVirt adds. */
export const launcherLabels = (vm: KObject | null | undefined, name: string): Labels => ({
  ...vm?.spec?.template?.metadata?.labels,
  'kubevirt.io': 'virt-launcher',
  'kubevirt.io/vm': name,
  'vm.kubevirt.io/name': name,
})

/** `all` is what an empty selector means where this one stands. */
export function selectorText(selector: Selector | undefined, all = 'all pods'): string {
  const labels = selector?.matchLabels ?? {}
  const keys = Object.keys(labels)
  const exprs = (selector?.matchExpressions ?? []).map((e) => [e.key, e.operator, e.values?.join('|')].filter(Boolean).join(' '))
  if (!keys.length && !exprs.length) return all
  const terms = [...keys.map((k) => `${k}=${labels[k]}`), ...exprs]
  if (terms.length === 1) {
    const vm = labels['vm.kubevirt.io/name'] ?? labels['kubevirt.io/vm']
    if (vm) return `VM ${vm}`
    if (labels['kubevirt.io'] === 'virt-launcher') return 'all VMs'
  }
  return terms.join(', ')
}

interface Peer {
  ipBlock?: { cidr: string; except?: string[] }
  namespaceSelector?: Selector
  podSelector?: Selector
}

export function peerText({ ipBlock, namespaceSelector, podSelector }: Peer): string {
  if (ipBlock) return `${ipBlock.cidr}${ipBlock.except?.length ? ` except ${ipBlock.except.join(', ')}` : ''}`
  const parts: string[] = []
  if (namespaceSelector) {
    const name = selectorText(namespaceSelector, '').replace(/^kubernetes\.io\/metadata\.name=/, '')
    parts.push(name ? `ns ${name}` : 'any namespace')
  }
  if (podSelector) parts.push(selectorText(podSelector))
  return parts.join(' / ')
}

interface Port {
  protocol?: string
  port?: number | string
  endPort?: number
}

export function portsText(ports: Port[] | undefined): string {
  if (!ports?.length) return 'all ports'
  return ports.map(({ protocol = 'TCP', port, endPort }) => [protocol, port === undefined ? '' : `/${port}`, endPort ? `-${endPort}` : ''].join('')).join(', ')
}
