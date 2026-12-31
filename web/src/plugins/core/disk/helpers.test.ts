import { describe, expect, it } from 'vitest'
import { pvc } from '@/test/fixtures/objects'
import { nameWith, sizeOf, toQuantity } from './helpers'

describe('names', () => {
  it('adds an ending', () => {
    expect(nameWith('Web 1', '-clone-ab12')).toBe('web-1-clone-ab12')
  })
  it('keeps the ending of a long name, for that is what tells two apart', () => {
    const name = nameWith('a'.repeat(63), '-snap-ab12')
    expect([name.length, name.slice(-11)]).toEqual([63, 'a-snap-ab12'])
    expect(nameWith(`${'a'.repeat(52)}-${'b'.repeat(10)}`, '-snap-ab12')).toBe(`${'a'.repeat(52)}-snap-ab12`)
  })
})

describe('sizes', () => {
  it('writes whole GiB as GiB, and the rest as MiB rounded up', () => {
    expect([toQuantity(2 * 1024 ** 3), toQuantity(1.5 * 1024 ** 3), toQuantity(1)]).toEqual(['2Gi', '1536Mi', '1Mi'])
  })
  it('reads what a claim got, else what it asked for', () => {
    expect(sizeOf(pvc('a', { status: { capacity: { storage: '3Gi' } } }))).toBe(3 * 1024 ** 3)
    expect(sizeOf(pvc('a', { status: { capacity: null } }))).toBe(40 * 1024 ** 3)
    expect(sizeOf(null)).toBe(0)
  })
})
