import { describe, expect, it } from 'vitest'
import { refKey, routeTo } from './nav'

describe('routeTo', () => {
  it('shows the datacenter for itself, and for something without a name', () => {
    expect(routeTo({ kind: 'datacenter' })).toEqual({ name: 'datacenter' })
    expect(routeTo({ kind: 'node' })).toEqual({ name: 'datacenter' })
    expect(routeTo({ kind: 'datacenter' }, 'events')).toEqual({ name: 'datacenter', params: { panel: 'events' } })
  })
  it('names the namespace only where there is one', () => {
    expect(routeTo({ kind: 'vm', namespace: 'lab', name: 'web-1' })).toEqual({ name: 'namespaced', params: { kind: 'vm', namespace: 'lab', name: 'web-1' } })
    expect(routeTo({ kind: 'vm', namespace: 'lab', name: 'web-1' }, 'console')).toEqual({ name: 'namespaced', params: { kind: 'vm', namespace: 'lab', name: 'web-1', panel: 'console' } })
    expect(routeTo({ kind: 'node', name: 'heron' })).toEqual({ name: 'cluster', params: { kind: 'node', name: 'heron' } })
    expect(routeTo({ kind: 'node', name: 'heron' }, 'pods')).toEqual({ name: 'cluster', params: { kind: 'node', name: 'heron', panel: 'pods' } })
  })
})

it('refKey tells apart the same name in two namespaces', () => {
  expect(refKey({ kind: 'vm', namespace: 'lab', name: 'a' })).toBe('vm/lab/a')
  expect(refKey({ kind: 'vm', name: 'a' })).toBe('vm//a')
  expect(refKey({ kind: 'datacenter' })).toBe('datacenter//')
})
