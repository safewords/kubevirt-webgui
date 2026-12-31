import { describe, expect, it } from 'vitest'
import type { KObject } from '@/api/types'
import { condition, node } from '@/test/fixtures/objects'
import { service } from '@/test/fixtures/networks'
import { endpoints, exposedVm, externalAddresses, nodeAddress, servicePorts } from './services'

const ssh = { name: 'ssh', port: 22, targetPort: 22, protocol: 'TCP' }

describe('a service', () => {
  it('exposes the VM its selector names', () => {
    expect(exposedVm(service('a', 'web-1'))).toBe('web-1')
    expect(exposedVm(service('a', 'web-1', [ssh], { spec: { selector: { 'vm.kubevirt.io/name': null, 'kubevirt.io/vm': 'older' } } }))).toBe('older')
    expect(exposedVm(service('a', 'web-1', [ssh], { spec: { selector: null } }))).toBeNull()
  })

  it('says which port leads where', () => {
    expect(servicePorts(service('a', 'web-1', [ssh, { port: 80, targetPort: 8080, nodePort: 30080 }, { port: 53, protocol: 'UDP' }]))).toBe('22/TCP, 80→8080/TCP (node 30080), 53/UDP')
    expect(servicePorts({ ...service('a', 'web-1'), spec: { type: 'ExternalName' } })).toBe('')
  })

  it('has the addresses it was given and those it asked for', () => {
    expect(externalAddresses(service('a', 'web-1', [ssh], { spec: { externalIPs: ['198.51.100.9'] }, status: { loadBalancer: { ingress: [{ ip: '198.51.100.7' }, { hostname: 'lb.example.com' }, {}] } } }))).toEqual(['198.51.100.7', 'lb.example.com', '198.51.100.9'])
    expect(externalAddresses(service('a', 'web-1'))).toEqual([])
  })
})

describe('the address of a node', () => {
  const outside = node('outside', { status: { addresses: [{ type: 'InternalIP', address: '192.0.2.11' }, { type: 'ExternalIP', address: '198.51.100.11' }] } })
  const inside = node('inside')

  it('is the public one, or else the internal one', () => {
    expect(nodeAddress([outside, inside])).toBe('198.51.100.11')
    expect(nodeAddress([inside, outside])).toBe('192.0.2.11')
    expect(nodeAddress([node('bare', { status: { addresses: null } })])).toBeUndefined()
    expect(nodeAddress([])).toBeUndefined()
  })

  it('is not that of a node that is down, unless they all are', () => {
    const down = (n: KObject) => ({ ...n, status: { ...n.status, conditions: [condition('Ready', 'Unknown')] } })
    expect(nodeAddress([down(outside), inside])).toBe('192.0.2.11')
    expect(nodeAddress([down(outside), down(inside)])).toBe('198.51.100.11')
  })

})

describe('where it is reached', () => {
  it('lists every way in', () => {
    const it = service('web', 'web-1', [{ port: 80, nodePort: 30080 }], { spec: { type: 'LoadBalancer' }, status: { loadBalancer: { ingress: [{ ip: '198.51.100.7' }] } } })
    expect(endpoints(it, '192.0.2.11')).toEqual(['198.51.100.7:80', '192.0.2.11:30080', 'web.virtual-machines.svc:80'])
    // Who may not list nodes does not know one.
    expect(endpoints(it, undefined)).toEqual(['198.51.100.7:80', 'web.virtual-machines.svc:80'])
  })

  it('puts IPv6 addresses in brackets', () => {
    const it = service('web', 'web-1', [{ port: 80, nodePort: 30080 }], { spec: { externalIPs: ['2001:db8::7'] } })
    expect(endpoints(it, '2001:db8::b')).toEqual(['[2001:db8::7]:80', '[2001:db8::b]:30080', 'web.virtual-machines.svc:80'])
  })

  it('lists a port that answers over TCP and UDP once', () => {
    expect(endpoints(service('dns', 'web-1', [{ port: 53, protocol: 'TCP' }, { port: 53, protocol: 'UDP' }]), undefined)).toEqual(['dns.virtual-machines.svc:53'])
  })

})
