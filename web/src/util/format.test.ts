import { afterEach, describe, expect, it, vi } from 'vitest'
import { age, bytes, cores, dateTime, duration, isDnsLabel, percent, quantity, randomSuffix, time, toDnsLabel } from './format'

afterEach(() => vi.useRealTimers())

describe('bytes', () => {
  it.each([
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
    [1024, '1.0 KiB'],
    [1536, '1.5 KiB'],
    [-2048, '-2.0 KiB'],
    [40 * 1024 ** 3, '40.0 GiB'],
    [5 * 1024 ** 5, '5.0 PiB'],
  ])('%d is %s', (value, text) => expect(bytes(value)).toBe(text))
  it('moves on to the next unit when rounding reaches it', () => {
    expect(bytes(1024 ** 2 - 1)).toBe('1.0 MiB')
    expect(bytes(1023.7)).toBe('1.0 KiB')
    expect(bytes(1023.9 * 1024, 0)).toBe('1 MiB')
  })
  it('has a unit for the largest quantities', () => {
    expect(bytes(3 * 1024 ** 6)).toBe('3.0 EiB')
    expect(bytes(5000 * 1024 ** 6)).toBe('5000.0 EiB')
  })
  it('takes how many digits to show', () => expect(bytes(1536, 0)).toBe('2 KiB'))
  it.each([null, undefined, NaN, Infinity])('%s is unknown', (value) => expect(bytes(value)).toBe('—'))
})

describe('quantity', () => {
  it.each([
    ['250m', 0.25],
    ['2Gi', 2 * 1024 ** 3],
    ['1k', 1000],
    ['1.5G', 1.5e9],
    ['1E', 1e18],
    ['12e6', 12e6],
    [' 4 ', 4],
    ['-1Ki', -1024],
    ['100n', 1e-7],
    [8, 8],
  ])('%s', (text, value) => expect(quantity(text)).toBeCloseTo(value, 10))
  it.each([null, undefined, '', 'plenty', '4 Gi'])('%s counts for nothing', (value) => expect(quantity(value)).toBe(0))
  it('takes a number with an unknown unit as it stands', () => expect(quantity('5x')).toBe(5))
})

describe('cores and percent', () => {
  it.each([
    [0, '0m'],
    [0.25, '250m'],
    [1, '1.00'],
    [9.5, '9.50'],
    [32, '32.0'],
  ])('%d cores is %s', (value, text) => expect(cores(value)).toBe(text))
  it('a thousand millicores is a core', () => expect(cores(0.9998)).toBe('1.00'))
  it('percent', () => {
    expect(percent(0.1234)).toBe('12.3%')
    expect(percent(1.5, 0)).toBe('150%')
  })
  it.each([null, undefined, NaN])('%s is unknown', (value) => {
    expect(cores(value)).toBe('—')
    expect(percent(value)).toBe('—')
  })
})

describe('duration and age', () => {
  const S = 1000
  const M = 60 * S
  const H = 60 * M
  const D = 24 * H
  it.each([
    [0, '0s'],
    [59 * S + 999, '59s'],
    [M, '1m'],
    [M + 5 * S, '1m 5s'],
    [H, '1h'],
    [H + 2 * M, '1h 2m'],
    [D, '1d'],
    [400 * D + 3 * H, '400d 3h'],
  ])('%d ms is %s', (ms, text) => expect(duration(ms)).toBe(text))
  it('is unknown rather than NaN, and never negative', () => {
    expect(duration(NaN)).toBe('—')
    expect(duration(Infinity)).toBe('—')
    expect(duration(-1500)).toBe('0s')
  })
  it('counts from a timestamp of either kind', () => {
    const now = Date.parse('2026-03-01T12:00:00Z')
    expect(age('2026-03-01T11:00:00Z', now)).toBe('1h')
    expect(age('2026-03-01T13:00:00+02:00', now)).toBe('1h')
    expect(age(now - 5000, now)).toBe('5s')
  })
  it('a clock ahead of ours is now, not the future', () => expect(age(Date.now() + 60_000)).toBe('0s'))
  it.each([null, undefined, '', 0, 'yesterday', NaN])('%s has no age', (value) => expect(age(value)).toBe('—'))
})

it('an age on screen grows by itself', async () => {
  vi.useFakeTimers()
  vi.resetModules()
  const fresh = await import('./format')
  const { computed } = await import('vue')
  const created = Date.now()
  const shown = computed(() => fresh.age(created))
  expect(shown.value).toBe('0s')
  vi.advanceTimersByTime(60_000)
  expect(shown.value).toBe('1m')
})

describe('dates, in the time zone of the browser', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone
    if (zone === undefined) delete process.env.TZ
  })
  it.each([
    ['UTC', '2026-01-01 23:30:05'],
    ['Asia/Tokyo', '2026-01-02 08:30:05'],
    ['America/St_Johns', '2026-01-01 20:00:05'],
  ])('%s', (tz, text) => {
    process.env.TZ = tz
    expect(dateTime('2026-01-01T23:30:05Z')).toBe(text)
    expect(time(Date.parse('2026-01-01T23:30:05Z'))).toBe(text.slice(11))
  })
  it('follows the clock into summer time', () => {
    process.env.TZ = 'Europe/Berlin'
    expect(dateTime('2026-03-29T00:59:59Z')).toBe('2026-03-29 01:59:59')
    expect(dateTime('2026-03-29T01:00:00Z')).toBe('2026-03-29 03:00:00')
  })
  it.each([null, undefined, '', 0, 'yesterday'])('%s is no date', (value) => expect(dateTime(value)).toBe('—'))
})

describe('names', () => {
  it('knows what Kubernetes accepts', () => {
    expect(isDnsLabel('web-1')).toBe(true)
    expect(isDnsLabel('a'.repeat(63))).toBe(true)
    for (const bad of ['', '-web', 'web-', 'Web', 'web_1', 'a'.repeat(64)]) expect(isDnsLabel(bad)).toBe(false)
  })
  it('makes one of anything typed', () => {
    expect(toDnsLabel('  My Büro Server #2 ')).toBe('my-b-ro-server-2')
    expect(toDnsLabel('???')).toBe('')
  })
  it('cut to length still ends in a letter or a digit', () => {
    const cut = toDnsLabel(`${'a'.repeat(62)} database`)
    expect(cut).toBe('a'.repeat(62))
    expect(isDnsLabel(cut)).toBe(true)
  })
  it('makes suffixes that fit in one', () => {
    expect(randomSuffix()).toMatch(/^[a-z0-9]{5}$/)
    expect(randomSuffix(12)).toHaveLength(12)
  })
})
