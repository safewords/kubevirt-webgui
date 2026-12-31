import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { gateway } from '@/api/gateway'
import { user } from '@/test/fixtures/session'
import { createdAt, isMe, plural, share, useNodeUsage, useNow } from './helpers'

describe('share', () => {
  it('is a part of a whole, and nothing when there is no whole', () => {
    expect(share(2, 8)).toBe(0.25)
    expect(share(2, 0)).toBeNull()
    expect(share(2, NaN)).toBeNull()
    expect(share(undefined, 8)).toBeNull()
  })
})

it('counts in words', () => {
  expect([plural(0, 'disk'), plural(1, 'disk'), plural(1200, 'disk'), plural(2, 'policy', 'policies')]).toEqual(['0 disks', '1 disk', `${(1200).toLocaleString()} disks`, '2 policies'])
})

it('reads when something was created', () => {
  expect(createdAt({ metadata: { name: 'a', uid: 'a', creationTimestamp: '2026-01-01T00:00:00Z' } })).toBe(Date.UTC(2026, 0, 1))
  expect(createdAt({ metadata: { name: 'a', uid: 'a' } })).toBe(0)
})

it('keeps the time until its screen closes', () => {
  vi.useFakeTimers({ now: 1000 })
  const scope = effectScope()
  const now = scope.run(() => useNow(500))!
  vi.advanceTimersByTime(500)
  expect(now.value).toBe(1500)
  scope.stop()
  vi.advanceTimersByTime(5000)
  expect(now.value).toBe(1500)
  expect(vi.getTimerCount()).toBe(0)
  vi.useRealTimers()
})

describe('useNodeUsage', () => {
  const watched = () => {
    const close = vi.fn()
    let say!: { event: (e: object) => void; end: (e?: object) => void }
    vi.spyOn(gateway, 'subscribe').mockImplementation((_topic, _params, event, end) => {
      say = { event, end: end as never }
      return { id: 's1', close }
    })
    const scope = effectScope()
    return { ...scope.run(useNodeUsage)!, scope, close, say: () => say }
  }

  it('holds the last figures, and why there are none', () => {
    const { usage, error, retry, scope, close, say } = watched()
    say().event({ type: 'nodes', nodes: { heron: { cpu: 1, memory: 2 } } })
    say().event({ type: 'error', error: { message: 'metrics-server is away' } })
    expect(error.value).toBe('metrics-server is away')
    expect(usage.value.heron.cpu).toBe(1)
    say().event({ type: 'nodes', nodes: {} })
    expect(error.value).toBeNull()
    say().event({ type: 'error' })
    expect(error.value).toBe('metrics-server gave no answer')
    say().event({ type: 'something new' })
    say().end({ message: 'forbidden' })
    expect(error.value).toBe('forbidden')
    retry()
    expect(close).toHaveBeenCalledTimes(1)
    say().end()
    expect(error.value).toBeNull()
    scope.stop()
    expect(close).toHaveBeenCalledTimes(2)
  })
})

it('knows whose access a binding is', () => {
  expect(isMe(user, { kind: 'ServiceAccount', name: 'ada', namespace: 'virtual-machines' })).toBe(true)
  expect(isMe(user, { kind: 'ServiceAccount', name: 'ada', namespace: 'lab' })).toBe(false)
  expect(isMe(user, { kind: 'User', name: user.username })).toBe(true)
  expect(isMe(user, { kind: 'User', name: 'ada' })).toBe(false)
  expect(isMe(user, { kind: 'Group', name: 'system:authenticated' })).toBe(true)
  expect(isMe(user, { kind: 'Group', name: 'vm-operators' })).toBe(false)
  expect(isMe(null, { kind: 'User', name: user.username })).toBe(false)
})
