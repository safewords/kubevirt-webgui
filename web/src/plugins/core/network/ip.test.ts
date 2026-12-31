import { describe, expect, it } from 'vitest'
import { parseCidr, parseIp, within } from './ip'

describe('addresses', () => {
  it('reads IPv4', () => {
    expect(parseIp('10.0.0.1')).toEqual({ bits: 32, value: 0x0a000001n })
    expect(parseIp('255.255.255.255')?.value).toBe(0xffffffffn)
    for (const wrong of ['', '10.0.0', '10.0.0.0.1', '10.0.0.256', '10.0.0.01', '10.0.0.-1', '10.0.0.a', ' 10.0.0.1']) expect(parseIp(wrong), wrong).toBeNull()
  })

  it('reads IPv6, shortened and not', () => {
    const one = (0x20010db8n << 96n) | 1n
    for (const same of ['2001:db8::1', '2001:0DB8:0:0:0:0:0:1', '2001:db8:0:0::0:1']) expect(parseIp(same), same).toEqual({ bits: 128, value: one })
    expect(parseIp('::')?.value).toBe(0n)
    expect(parseIp('fe80::')?.value).toBe(0xfe80n << 112n)
    expect(parseIp('::ffff:192.0.2.1')?.value).toBe(0xffffc0000201n)
    for (const wrong of [':', ':::', '2001:db8', '1:2:3:4:5:6:7:8:9', '1:2:3:4::5:6:7:8', '2001::db8::1', '2001:db8::g', '2001:db8::12345', '::ffff:192.0.2.256', 'fe80::1%eth0']) expect(parseIp(wrong), wrong).toBeNull()
  })
})

describe('ranges', () => {
  it('needs a length that fits', () => {
    expect(parseCidr('10.0.0.0/8')).toMatchObject({ bits: 32, prefix: 8 })
    expect(parseCidr('0.0.0.0/0')).toMatchObject({ prefix: 0 })
    expect(parseCidr('2001:db8::/128')).toMatchObject({ bits: 128, prefix: 128 })
    for (const wrong of ['10.0.0.0', '10.0.0.0/', '10.0.0.0/33', '10.0.0.0/08', '10.0.0.0/8/8', '10.0.0.0/-1', '2001:db8::/129', 'lan/8']) expect(parseCidr(wrong), wrong).toBeNull()
  })

  it('knows what lies within what', () => {
    const inside = (a: string, b: string) => within(parseCidr(a)!, parseCidr(b)!)
    expect(inside('10.1.0.0/16', '10.0.0.0/8')).toBe(true)
    expect(inside('10.1.0.0/16', '0.0.0.0/0')).toBe(true)
    expect(inside('2001:db8:1::/48', '2001:db8::/32')).toBe(true)
    expect(inside('10.0.0.0/8', '10.0.0.0/8')).toBe(false)
    expect(inside('10.0.0.0/8', '10.1.0.0/16')).toBe(false)
    expect(inside('192.0.2.0/24', '10.0.0.0/8')).toBe(false)
    expect(inside('::/8', '0.0.0.0/0')).toBe(false)
  })
})
