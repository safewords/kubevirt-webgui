import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway } from '@/api/gateway'
import { cephOsds, cephStatus } from '@/test/fixtures/ceph'
import { ceph, refreshCeph, refreshSoon, useCephPolling } from './useCeph'

/** The server, answering `ceph.status` one request at a time, when told to. */
const waiting: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }> = []
const call = vi.spyOn(gateway, 'call')
let stop: (() => void) | null = null
const start = () => (stop = useCephPolling())
const leave = () => {
  stop?.()
  stop = null
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  waiting.length = 0
  call.mockReset().mockImplementation((method: string) =>
    method === 'ceph.osds' ? Promise.resolve(cephOsds()) : new Promise((resolve, reject) => waiting.push({ resolve, reject })),
  )
})
afterEach(() => {
  leave()
  vi.useRealTimers()
})

describe('asking Ceph', () => {
  it('asks at once, then every 15 seconds while someone looks', async () => {
    start()
    expect(ceph.loading).toBe(true)
    waiting[0].resolve(cephStatus())
    await settle()
    expect(ceph.status?.configured).toBe(true)
    expect(ceph.osds?.osds).toHaveLength(6)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(waiting).toHaveLength(2)
    waiting[1].resolve(cephStatus())
    await settle()
    leave()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(waiting).toHaveLength(2)
  })

  it('does not pile up requests on a manager that is slow', async () => {
    start()
    await vi.advanceTimersByTimeAsync(50_000)
    expect(waiting).toHaveLength(1)
  })

  it('keeps the newer answer when an older one arrives after it', async () => {
    start()
    void refreshCeph()
    waiting[1].resolve(cephStatus({ source: 'newer' }))
    await settle()
    expect(ceph.loading).toBe(false)
    waiting[0].resolve(cephStatus({ source: 'older' }))
    await settle()
    expect(ceph.status?.source).toBe('newer')
  })

  it('does not let an old failure cover a newer answer', async () => {
    start()
    void refreshCeph()
    waiting[1].resolve(cephStatus())
    await settle()
    waiting[0].reject({ code: 'Timeout', status: 0, message: 'no answer' })
    await settle()
    expect(ceph.statusError).toBeNull()
  })

  it('keeps the figures it has when a later request fails', async () => {
    start()
    waiting[0].resolve(cephStatus())
    await settle()
    await vi.advanceTimersByTimeAsync(15_000)
    waiting[1].reject({ code: 'Timeout', status: 0, message: 'no answer from the server' })
    await settle()
    expect(ceph.statusError).toBe('no answer from the server')
    expect(ceph.status).not.toBeNull()
  })

  it('says why the OSDs are not available, and still shows the health', async () => {
    call.mockImplementation((method: string) => (method === 'ceph.osds' ? Promise.reject(new Error('refused')) : Promise.resolve(cephStatus())))
    start()
    await settle()
    expect(ceph.osds).toEqual({ available: false, reason: 'refused' })
    expect(ceph.status?.health?.status).toBe('HEALTH_OK')
  })

  it('forgets everything when the last view closes, also an answer still on its way', async () => {
    start()
    const other = useCephPolling()
    waiting[0].resolve(cephStatus())
    await settle()
    other()
    expect(ceph.osds?.manage).toBe(true)
    void refreshCeph()
    leave()
    expect(ceph.status).toBeNull()
    expect(ceph.osds).toBeNull()
    waiting[1].resolve(cephStatus())
    await settle()
    expect(ceph.status).toBeNull()
    expect(ceph.loading).toBe(false)
  })

  it('looks again shortly after a change, unless the view was closed', async () => {
    start()
    waiting[0].resolve(cephStatus())
    await settle()
    refreshSoon()
    refreshSoon()
    await vi.advanceTimersByTimeAsync(1500)
    expect(waiting).toHaveLength(2)
    refreshSoon()
    leave()
    refreshSoon()
    await vi.advanceTimersByTimeAsync(5000)
    expect(waiting).toHaveLength(2)
  })
})
