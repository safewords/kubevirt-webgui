import { describe, expect, it } from 'vitest'
import { vm } from '@/test/fixtures/objects'
import { launcherLabels, peerText, portsText, selects, selectorText } from './selectors'

const labels = { app: 'web', tier: 'front' }
const expression = (key: string, operator: string, values?: string[]) => ({ matchExpressions: [{ key, operator, values }] })

describe('selects', () => {
  it('needs every label and every expression', () => {
    expect(selects(undefined, labels)).toBe(true)
    expect(selects({}, labels)).toBe(true)
    expect(selects({ matchLabels: labels }, labels)).toBe(true)
    expect(selects({ matchLabels: { app: 'web', tier: 'back' } }, labels)).toBe(false)
    expect(selects({ matchLabels: { app: 'web' }, ...expression('tier', 'DoesNotExist') }, labels)).toBe(false)
  })

  it.each([
    ['app', 'In', ['web', 'api'], true],
    ['app', 'In', ['api'], false],
    ['app', 'NotIn', ['web'], false],
    // As in Kubernetes, something without the label is not in the list either.
    ['zone', 'NotIn', ['north'], true],
    ['zone', 'In', ['north'], false],
    ['app', 'Exists', undefined, true],
    ['zone', 'Exists', undefined, false],
    ['zone', 'DoesNotExist', undefined, true],
  ] as const)('%s %s %s: %s', (key, operator, values, expected) => {
    expect(selects(expression(key, operator, values as string[] | undefined), labels)).toBe(expected)
  })
})

it('knows the labels of a launcher pod', () => {
  const web = vm('web-1', { spec: { template: { metadata: { labels: { tier: 'front' } } } } })
  expect(launcherLabels(web, 'web-1')).toMatchObject({ tier: 'front', 'kubevirt.io': 'virt-launcher', 'vm.kubevirt.io/name': 'web-1' })
  expect(launcherLabels(null, 'gone')).toEqual({ 'kubevirt.io': 'virt-launcher', 'kubevirt.io/vm': 'gone', 'vm.kubevirt.io/name': 'gone' })
})

describe('in words', () => {
  it('calls a VM a VM', () => {
    expect(selectorText({ matchLabels: { 'vm.kubevirt.io/name': 'web-1' } })).toBe('VM web-1')
    expect(selectorText({ matchLabels: { 'kubevirt.io/vm': 'web-1' } })).toBe('VM web-1')
    expect(selectorText({ matchLabels: { 'kubevirt.io': 'virt-launcher' } })).toBe('all VMs')
    expect(selectorText(undefined)).toBe('all pods')
    expect(selectorText({ matchLabels: labels, ...expression('zone', 'In', ['north', 'south']) })).toBe('app=web, tier=front, zone In north|south')
    expect(selectorText(expression('zone', 'Exists'))).toBe('zone Exists')
  })

  it('leaves out nothing that narrows it', () => {
    expect(selectorText({ matchLabels: { 'vm.kubevirt.io/name': 'web-1', tier: 'front' } })).toBe('vm.kubevirt.io/name=web-1, tier=front')
    expect(selectorText({ matchLabels: { 'kubevirt.io': 'virt-launcher' }, ...expression('vm.kubevirt.io/name', 'NotIn', ['web-1']) })).toBe('kubevirt.io=virt-launcher, vm.kubevirt.io/name NotIn web-1')
    expect(peerText({ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'lab', team: 'red' } } })).toBe('ns lab, team=red')
  })

  it('does not call every namespace a pod', () => {
    expect(peerText({ namespaceSelector: {} })).toBe('any namespace')
    expect(peerText({ namespaceSelector: {}, podSelector: { matchLabels: { app: 'dns' } } })).toBe('any namespace / app=dns')
  })

  it('names who may connect', () => {
    expect(peerText({ ipBlock: { cidr: '10.0.0.0/8' } })).toBe('10.0.0.0/8')
    expect(peerText({ ipBlock: { cidr: '10.0.0.0/8', except: ['10.1.0.0/16', '10.2.0.0/16'] } })).toBe('10.0.0.0/8 except 10.1.0.0/16, 10.2.0.0/16')
    expect(peerText({ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'lab' } } })).toBe('ns lab')
    expect(peerText({ namespaceSelector: { matchLabels: { team: 'red' } }, podSelector: {} })).toBe('ns team=red / all pods')
  })

  it('names the ports', () => {
    expect(portsText(undefined)).toBe('all ports')
    expect(portsText([])).toBe('all ports')
    expect(portsText([{ port: 53, protocol: 'UDP' }, { port: 'http' }, { port: 8000, endPort: 8080 }, { protocol: 'SCTP' }])).toBe('UDP/53, TCP/http, TCP/8000-8080, SCTP')
  })
})
