import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { gateway } from '@/api/gateway'
import type { Discovery } from '@/api/types'
import { discovery, discoveryWithout } from '@/test/fixtures/discovery'
import { useCluster } from './cluster'

let pinia: Pinia
let call: MockInstance<typeof gateway.call>
let answers: Record<string, () => unknown>
const spaces = (...names: string[]) => ({ canList: true, namespaces: names.map((name) => ({ name })) })
const later = () => {
  let answer!: (value: unknown) => void
  const promise = new Promise((resolve) => (answer = resolve))
  return { promise, answer }
}

beforeEach(() => {
  vi.useFakeTimers()
  pinia = createPinia()
  setActivePinia(pinia)
  answers = { 'cluster.discovery': () => structuredClone(discovery), 'cluster.namespaces': () => spaces('lab', 'default') }
  call = vi.spyOn(gateway, 'call').mockImplementation(async (method) => answers[method]() as never)
})
afterEach(() => {
  disposePinia(pinia)
  vi.useRealTimers()
  vi.restoreAllMocks()
  gateway.state.value = 'closed'
})

it('knows what the cluster serves', async () => {
  const c = useCluster()
  expect([c.has('kubevirt.io'), c.preferred('kubevirt.io'), c.versionFor('kubevirt.io', 'virtualmachines'), c.kubevirtVersion, c.kubernetesVersion]).toEqual([false, null, null, null, null])
  await c.load()
  expect([c.kubevirtVersion, c.kubernetesVersion, c.namespaceNames, c.canListNamespaces]).toEqual(['v1.9.0', 'v1.36.2', ['default', 'lab'], true])
  expect(['v1', 'kubevirt.io', 'kubevirt.io/v1/virtualmachines', 'v1/nodes'].map(c.has)).toEqual([true, true, true, true])
  expect(['example.com', 'kubevirt.io/v2/virtualmachines', 'v1/teapots'].map(c.has)).toEqual([false, false, false])
  expect([c.preferred('kubevirt.io'), c.preferred('example.com')]).toEqual(['kubevirt.io/v1', null])
})

it('finds the version that serves a resource, the preferred one first', async () => {
  const mixed: Discovery = {
    serverVersion: { gitVersion: 'v1.36.2' },
    kubevirtVersion: null,
    groups: [{ name: 'snapshot.kubevirt.io', preferredVersion: 'v1', versions: ['v1alpha1', 'v1', 'v1beta1'] }],
    resources: { 'snapshot.kubevirt.io/v1': [], 'snapshot.kubevirt.io/v1beta1': [{ name: 'virtualmachinesnapshots', kind: 'VirtualMachineSnapshot', namespaced: true, verbs: [] }] },
  }
  answers['cluster.discovery'] = () => mixed
  const c = useCluster()
  await c.load()
  expect(c.versionFor('snapshot.kubevirt.io', 'virtualmachinesnapshots')).toBe('snapshot.kubevirt.io/v1beta1')
  expect(c.versionFor('snapshot.kubevirt.io', 'teapots')).toBeNull()
  expect(c.versionFor('example.com', 'teapots')).toBeNull()
})

describe('reading it again', () => {
  it('replaces what it knows only when something changed', async () => {
    const c = useCluster()
    await c.load()
    const first = c.discovery
    await c.load(true)
    expect(call).toHaveBeenCalledWith('cluster.discovery', { refresh: true })
    expect(c.discovery).toBe(first)
    answers['cluster.discovery'] = () => discoveryWithout('cdi.kubevirt.io')
    await c.load()
    expect(c.has('cdi.kubevirt.io')).toBe(false)
  })

  it('notices an upgraded cluster, and a group that prefers another version', async () => {
    const c = useCluster()
    await c.load()
    answers['cluster.discovery'] = () => ({ ...discovery, serverVersion: { gitVersion: 'v1.37.0' } })
    await c.load()
    expect(c.kubernetesVersion).toBe('v1.37.0')
    answers['cluster.discovery'] = () => ({ ...discovery, groups: [{ name: 'kubevirt.io', preferredVersion: 'v2', versions: ['v1', 'v2'] }] })
    await c.load()
    expect(c.preferred('kubevirt.io')).toBe('kubevirt.io/v2')
  })

  it('happens every minute while connected, once however often it is asked for', async () => {
    const c = useCluster()
    c.startPolling()
    c.startPolling()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(call).not.toHaveBeenCalled()
    gateway.state.value = 'open'
    await vi.advanceTimersByTimeAsync(60_000)
    expect(call).toHaveBeenCalledTimes(2)
    disposePinia(pinia)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('keeps an error on screen until it has worked', async () => {
    const c = useCluster()
    answers['cluster.discovery'] = () => {
      throw { code: 'InternalError', status: 500, message: 'the API server is away' }
    }
    await c.load()
    expect([c.error, c.loading]).toEqual(['the API server is away', false])
    const slow = later()
    answers['cluster.discovery'] = () => slow.promise
    const again = c.load()
    expect([c.error, c.loading]).toEqual(['the API server is away', true])
    slow.answer(discovery)
    await again
    expect([c.error, c.loading]).toEqual([null, false])
  })

  it('does not put an older answer over a newer one', async () => {
    const c = useCluster()
    const slow = later()
    answers['cluster.discovery'] = () => slow.promise
    const poll = c.load()
    answers['cluster.discovery'] = () => discovery
    const rescan = c.load(true)
    await rescan
    expect(c.loading).toBe(false)
    slow.answer(discoveryWithout('kubevirt.io'))
    await poll
    expect(c.has('kubevirt.io')).toBe(true)
  })

  it('does not report the failure of an older try', async () => {
    const c = useCluster()
    let fail!: (error: unknown) => void
    answers['cluster.discovery'] = () => new Promise((_, reject) => (fail = reject))
    const poll = c.load()
    answers['cluster.discovery'] = () => discovery
    await c.load()
    fail(new Error('lost'))
    await poll
    expect(c.error).toBeNull()
  })

  it('does not lose a namespace that was made while it was under way', async () => {
    const c = useCluster()
    const slow = later()
    answers['cluster.namespaces'] = () => slow.promise
    const poll = c.load()
    answers['cluster.namespaces'] = () => spaces('lab', 'new')
    await c.reloadNamespaces()
    slow.answer(spaces('lab'))
    await poll
    expect(c.namespaceNames).toEqual(['lab', 'new'])
  })
})
