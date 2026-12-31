import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'
import { gateway } from '@/api/gateway'
import { can, resetAccess } from './access'

const start = { verb: 'update', group: 'kubevirt.io', resource: 'virtualmachines', namespace: 'lab' }
let call: MockInstance<typeof gateway.call>
const checks = () => call.mock.calls.map(([, params]) => (params as { checks: object[] }).checks)

beforeEach(() => {
  vi.useFakeTimers()
  resetAccess()
  call = vi.spyOn(gateway, 'call')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('asks once for everything a screen wants to know', async () => {
  call.mockResolvedValueOnce([{ allowed: true }, { allowed: false }])
  expect([can(start), can(start), can({ verb: 'list', resource: 'nodes' })]).toEqual([undefined, undefined, undefined])
  await vi.advanceTimersByTimeAsync(15)
  expect(call).toHaveBeenCalledOnce()
  expect(checks()).toEqual([[start, { verb: 'list', group: '', resource: 'nodes' }]])
  expect([can(start), can({ verb: 'list', resource: 'nodes' })]).toEqual([true, false])
})

it('asks in parts the server takes, and takes a missing answer for a no', async () => {
  call.mockResolvedValueOnce(Array.from({ length: 200 }, () => ({ allowed: true }))).mockResolvedValueOnce([])
  for (let i = 0; i < 201; i++) can({ ...start, name: `web-${i}` })
  await vi.advanceTimersByTimeAsync(15)
  expect(checks().map((part) => part.length)).toEqual([200, 1])
  expect([can({ ...start, name: 'web-0' }), can({ ...start, name: 'web-200' })]).toEqual([true, false])
})

it('asks again after a minute, and answers from memory until it knows', async () => {
  call.mockResolvedValueOnce([{ allowed: true }]).mockResolvedValueOnce([{ allowed: false }])
  can(start)
  await vi.advanceTimersByTimeAsync(60_015)
  expect(can(start)).toBe(true)
  await vi.advanceTimersByTimeAsync(15)
  expect(can(start)).toBe(false)
})

it('leaves it to the server when it cannot find out', async () => {
  call.mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce([{ allowed: false }])
  can(start)
  await vi.advanceTimersByTimeAsync(15)
  expect(can(start)).toBe(true)
  await vi.advanceTimersByTimeAsync(10_000)
  can(start)
  await vi.advanceTimersByTimeAsync(15)
  expect(can(start)).toBe(false)
})

it('does not turn a no into a yes because the connection was lost', async () => {
  call.mockResolvedValueOnce([{ allowed: false }]).mockRejectedValueOnce(new Error('lost'))
  can(start)
  await vi.advanceTimersByTimeAsync(60_015)
  can(start)
  await vi.advanceTimersByTimeAsync(15)
  expect(can(start)).toBe(false)
})

it('forgets the answers for someone else, also the ones on their way', async () => {
  let answer!: (value: unknown) => void
  call.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  can(start)
  await vi.advanceTimersByTimeAsync(15)
  can({ ...start, name: 'not asked yet' })
  resetAccess()
  answer([{ allowed: true }])
  await vi.advanceTimersByTimeAsync(15)
  expect(call).toHaveBeenCalledOnce()
  expect(can(start)).toBeUndefined()
})

it('does not take a failure for someone else as an answer', async () => {
  let fail!: (error: Error) => void
  call.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  can(start)
  await vi.advanceTimersByTimeAsync(15)
  resetAccess()
  fail(new Error('lost'))
  await vi.advanceTimersByTimeAsync(1)
  expect(can(start)).toBeUndefined()
})
