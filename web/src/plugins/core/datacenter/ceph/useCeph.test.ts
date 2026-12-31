import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway } from '@/api/gateway'
import { cephHistory, cephOsds, cephStatus, degradedStatus, promOsd, unreachable } from '@/test/fixtures/ceph'
import { ceph, checkHelp, count, fillOf, headline, historyWindowMs, latencyPoints, ms, ops, points, rate, refreshCeph, refreshSoon, shareInPlace, useCephPolling } from './useCeph'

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

describe('the headline', () => {
  const say = (status: object) => {
    ceph.status = status as never
    return headline.value
  }
  const checks = (...names: string[]) => ({ health: { status: 'HEALTH_ERR', checks: names.map((name) => ({ name, severity: 'HEALTH_ERR' })) } })

  it('is calm about a healthy cluster, and about housekeeping', () => {
    expect(say(cephStatus())).toMatchObject({ level: 'ok', title: 'Ceph is healthy' })
    expect(say(cephStatus(checks('RECENT_CRASH')))).toMatchObject({ level: 'ok', detail: 'Only housekeeping items are raised.' })
  })

  it('does not guess when nothing is known', () => {
    ceph.status = null
    expect(headline.value).toMatchObject({ level: 'unknown', detail: 'No figures from the cluster yet.' })
    expect(say(unreachable)).toMatchObject({ level: 'unknown', detail: 'No manager answered with figures.' })
  })

  it('says how many copies are missing and where the OSDs are down', () => {
    expect(say(degradedStatus())).toEqual({
      level: 'warn',
      title: 'Data is available, with reduced redundancy',
      detail: '2 OSDs are down (on plover); 1.7% of data copies are missing; osd.1 is slow.',
    })
  })

  it('never says 0.0% is missing', () => {
    expect(say(cephStatus({ objects: { degraded: 3, copies: 1_260_000 } })).detail).toBe('under 0.1% of data copies are missing.')
    expect(say(cephStatus({ objects: { degraded: 3 } })).detail).toBe('3 data copies are missing.')
    expect(shareInPlace(3, 1_260_000)).toBe('99.9%')
    expect(shareInPlace(0, 1_260_000)).toBe('100.0%')
    expect(shareInPlace(9, 3)).toBe('0.0%')
  })

  it('writes whole sentences when a check has no figures with it', () => {
    expect(say(cephStatus(checks('PG_AVAILABILITY'))).detail).toBe('Disks on the affected placement groups hang until they recover.')
    expect(say(cephStatus(checks('PG_DEGRADED'))).detail).toBe(checkHelp('PG_DEGRADED').meaning)
    expect(say(cephStatus(checks('OSD_FULL')))).toMatchObject({ level: 'bad', detail: checkHelp('OSD_FULL').fix })
    expect(say(cephStatus(checks('POOL_FULL')))).toMatchObject({ level: 'bad', title: 'Writes are blocked: a pool is full' })
  })

  it('does not call damaged or lost data safe', () => {
    expect(say(cephStatus(checks('PG_DAMAGED')))).toMatchObject({ level: 'bad', title: 'Some copies of data are damaged' })
    expect(say(cephStatus(checks('OSD_SCRUB_ERRORS'))).level).toBe('bad')
    expect(say(cephStatus(checks('OBJECT_UNFOUND')))).toMatchObject({ level: 'bad', title: 'Some data cannot be found' })
    expect(say(cephStatus({ objects: { unfound: 2 } })).level).toBe('bad')
  })

  it('does not call a slow disk, or a disk taken out, a loss of redundancy', () => {
    expect(say(cephStatus({ osds: [promOsd(0, { commitLatencyMs: 80 }), promOsd(1, { commitLatencyMs: 90 })] }))).toEqual({ level: 'warn', title: 'Data is safe; some things need attention', detail: 'osd.0, osd.1 are slow.' })
    expect(say(cephStatus({ osds: [promOsd(0, { up: false, in: false, host: null })], ...checks('OSD_DOWN', 'MON_DOWN') }))).toMatchObject({
      title: 'Data is safe; some things need attention',
      detail: '1 OSD is down; A monitor is out of quorum.',
    })
  })

  it('counts an OSD that just went down as reduced redundancy', () => {
    expect(say(cephStatus({ osds: [promOsd(0, { up: false })] })).title).toBe('Data is available, with reduced redundancy')
    expect(say({ ...checks('MON_DOWN') }).level).toBe('warn')
  })

  it('has something to say about a check it does not know', () => {
    expect(checkHelp('NEW_CHECK')).toMatchObject({ title: 'NEW_CHECK', urgency: 'soon' })
  })
})

describe('figures', () => {
  it('writes rates from bytes to tebibytes', () => {
    expect([null, 512, 2048, 20 * 1024 ** 2, 3 * 1024 ** 3, 2 * 1024 ** 4, 5000 * 1024 ** 4].map(rate)).toEqual(['0 B/s', '512 B/s', '2.0 KiB/s', '20 MiB/s', '3.0 GiB/s', '2.0 TiB/s', '5000 TiB/s'])
  })

  it('writes operations, counts and latency short', () => {
    expect([undefined, 3.21, 42.4, 1500, 2_400_000].map(ops)).toEqual(['0.0', '3.2', '42', '1.5k', '2.4M'])
    expect(count(null)).toBe('0')
    expect(count(1_260_000)).toBe((1_260_000).toLocaleString())
    expect([2.34, 118.4].map(ms)).toEqual(['2.3 ms', '118 ms'])
  })

  it('turns history columns into points, leaving out what was not measured', () => {
    const history = cephHistory({}, 5)
    expect(points(history, 'usedBytes')).toHaveLength(5)
    expect(points({ ...history, usedBytes: [] }, 'usedBytes')[0].value).toBe(0)
    expect(points(undefined, 'usedBytes')).toEqual([])
    expect(latencyPoints(history, 0)).toHaveLength(4)
    expect(latencyPoints(history, 99)).toEqual([])
    expect(latencyPoints(undefined, 0)).toEqual([])
  })

  it('shows at least 15 minutes and at most 6 hours', () => {
    const MIN = 60_000
    expect(historyWindowMs(undefined)).toBe(15 * MIN)
    expect(historyWindowMs(cephHistory({}, 10))).toBe(15 * MIN)
    expect(historyWindowMs(cephHistory({}, 121))).toBeCloseTo(66 * MIN, -3)
    expect(historyWindowMs(cephHistory({}, 2000))).toBe(360 * MIN)
  })
})

it('knows a fill only when both its use and its size are known', () => {
  expect([fillOf(1, 4), fillOf(0, 4), fillOf(null, 4), fillOf(1, 0), fillOf(1, undefined)]).toEqual([0.25, 0, null, null, null])
})
