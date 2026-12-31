import { effectScope, ref, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway, type RpcError } from '@/api/gateway'
import type { KObject, WatchParams } from '@/api/types'
import { resetWatches, useMultiWatch, useObject, useWatch, type WatchResult } from './watch'

interface Opened {
  params: WatchParams
  emit: (event: object) => void
  end: (error?: RpcError) => void
  close: ReturnType<typeof vi.fn>
}
const nodes: WatchParams = { apiVersion: 'v1', resource: 'nodes' }
const forbidden = { code: 'Forbidden', status: 403, message: 'you may not list nodes' }
const named = (name: string, extra: object = {}): KObject => ({ apiVersion: 'v1', kind: 'Node', metadata: { name, uid: `uid-${name}` }, ...extra })

let opened: Opened[]
let scopes: EffectScope[]
/** What a component does: watch while it is there. */
function mount<T>(setup: () => T): T & { unmount(): void } {
  const scope = effectScope(true)
  scopes.push(scope)
  return { ...(scope.run(setup) as T), unmount: () => scope.stop() }
}
const names = (result: Pick<WatchResult, 'items'>) => result.items.value.map((o) => o.metadata.name)
const state = (result: Pick<WatchResult, 'synced' | 'error'>) => [result.synced.value, result.error.value?.message ?? null]

beforeEach(() => {
  vi.useFakeTimers()
  opened = []
  scopes = []
  vi.spyOn(gateway, 'subscribe').mockImplementation((_topic, params, emit, end) => {
    const close = vi.fn()
    opened.push({ params: params as unknown as WatchParams, emit, end: end!, close })
    return { id: `s${opened.length}`, close }
  })
})
afterEach(() => {
  scopes.forEach((scope) => scope.stop())
  resetWatches()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('keeps a list as the cluster changes it', () => {
  const list = mount(() => useWatch(nodes))
  expect([...state(list), names(list)]).toEqual([false, null, []])
  opened[0].emit({ type: 'SYNC', items: [named('heron'), { metadata: { name: 'no-uid', namespace: 'lab' } }, { metadata: { name: 'bare' } }] })
  opened[0].emit({ type: 'ADDED', object: named('egret') })
  opened[0].emit({ type: 'MODIFIED', object: named('heron', { spec: { unschedulable: true } }) })
  opened[0].emit({ type: 'DELETED', object: { metadata: { name: 'bare' } } })
  opened[0].emit({ type: 'DELETED', object: {} })
  expect(names(list)).toEqual(['heron', 'no-uid', 'egret'])
  expect(list.items.value[0].spec).toEqual({ unschedulable: true })
  // The watch has been cut: the new list replaces the old one.
  opened[0].emit({ type: 'ERROR', error: { message: 'cut' } })
  expect(state(list)).toEqual([true, 'cut'])
  opened[0].emit({ type: 'SYNC', items: [named('egret')] })
  expect([...state(list), names(list)]).toEqual([true, null, ['egret']])
})

describe('sharing', () => {
  it('asks the server once for the same thing', () => {
    const one = mount(() => useWatch(nodes))
    mount(() => useWatch(() => ({ ...nodes })))
    mount(() => useWatch({ ...nodes, labelSelector: 'zone=a' }))
    expect(opened.map((o) => o.params.labelSelector)).toEqual([undefined, 'zone=a'])
    one.unmount()
    vi.advanceTimersByTime(60_000)
    expect(opened[0].close).not.toHaveBeenCalled()
  })

  it('lingers for a while after the last one left', () => {
    mount(() => useWatch(nodes)).unmount()
    vi.advanceTimersByTime(20_000)
    const back = mount(() => useWatch(nodes))
    vi.advanceTimersByTime(60_000)
    expect(opened).toHaveLength(1)
    expect(opened[0].close).not.toHaveBeenCalled()
    back.unmount()
    vi.advanceTimersByTime(30_000)
    expect(opened[0].close).toHaveBeenCalledOnce()
    mount(() => useWatch(nodes))
    expect(opened).toHaveLength(2)
  })

  it('follows what it is asked to watch, and watches nothing for nothing', async () => {
    const params = ref<WatchParams | null>(null)
    const list = mount(() => useWatch(params))
    list.retry()
    expect([opened.length, ...state(list), names(list)]).toEqual([0, false, null, []])
    params.value = nodes
    await Promise.resolve()
    opened[0].emit({ type: 'SYNC', items: [named('heron')] })
    expect(names(list)).toEqual(['heron'])
    params.value = null
    await Promise.resolve()
    expect(names(list)).toEqual([])
  })

  it('starts from nothing after a reset', () => {
    const before = mount(() => useWatch(nodes))
    mount(() => useWatch({ ...nodes, name: 'heron' })).unmount()
    resetWatches()
    expect(opened.map((o) => o.close.mock.calls.length)).toEqual([1, 1])
    // What was on screen lets go late: the new watch is not its to close.
    before.unmount()
    vi.advanceTimersByTime(20_000)
    const after = mount(() => useWatch(nodes))
    vi.advanceTimersByTime(20_000)
    mount(() => useWatch(nodes))
    expect(opened).toHaveLength(3)
    after.unmount()
  })
})

describe('a watch the server refused', () => {
  it('says so, and asks again when told', () => {
    const list = mount(() => useWatch(nodes))
    opened[0].end(forbidden)
    expect(state(list)).toEqual([true, 'you may not list nodes'])
    mount(() => useWatch(nodes))
    expect(opened).toHaveLength(1)
    list.retry()
    expect(state(list)).toEqual([false, null])
    list.retry()
    expect(opened[1].close).toHaveBeenCalledOnce()
    opened[2].end()
    expect(state(list)).toEqual([false, null])
  })

  it('is asked for again when the screen is opened again', () => {
    const list = mount(() => useWatch(nodes))
    opened[0].end(forbidden)
    list.unmount()
    const again = mount(() => useWatch(nodes))
    expect(opened).toHaveLength(2)
    expect(state(again)).toEqual([false, null])
  })
})

it('watches one object', () => {
  const node = mount(() => useObject({ ...nodes, name: 'heron' }))
  expect(node.object.value).toBeNull()
  opened[0].emit({ type: 'SYNC', items: [named('heron')] })
  expect(node.object.value?.metadata.name).toBe('heron')
})

describe('several namespaces', () => {
  const pods = { apiVersion: 'v1', resource: 'pods' }

  it('are one list', async () => {
    const spaces = ref<string[] | null>(['lab', 'default'])
    const list = mount(() => useMultiWatch(pods, spaces))
    expect(opened.map((o) => o.params.namespace)).toEqual(['lab', 'default'])
    opened[0].emit({ type: 'SYNC', items: [named('a')] })
    expect([...state(list), names(list)]).toEqual([false, null, ['a']])
    opened[1].end(forbidden)
    expect([...state(list), names(list)]).toEqual([true, 'you may not list nodes', ['a']])
    // Only what failed is asked for again.
    list.retry()
    expect(opened.map((o) => o.params.namespace)).toEqual(['lab', 'default', 'default'])
    spaces.value = null
    await Promise.resolve()
    expect(opened.at(-1)!.params.namespace).toBeUndefined()
  })

  // A cluster without the resource: a table that waits for it would wait forever.
  it('are nothing to wait for when there is nothing to watch', () => {
    const list = mount(() => useMultiWatch(null, null))
    expect([opened.length, ...state(list), names(list)]).toEqual([0, true, null, []])
  })
})
