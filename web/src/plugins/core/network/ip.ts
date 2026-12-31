/** IP addresses and ranges, as strictly as the API server reads them. */

export interface Ip {
  /** 32 for IPv4, 128 for IPv6. */
  bits: number
  value: bigint
}
export interface Cidr extends Ip {
  prefix: number
}

const number = (parts: number[], bits: bigint) => parts.reduce((value, part) => (value << bits) | BigInt(part), 0n)

function v4(text: string): number[] | null {
  const parts = text.split('.')
  // No leading zeros: some tools read those as octal.
  return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255) ? parts.map(Number) : null
}

function v6(text: string): number[] | null {
  // The last 32 bits may be written as an IPv4 address.
  const tail = /^(.*:)([\d.]+\.[\d.]+)$/.exec(text)
  if (tail) {
    const four = v4(tail[2])
    if (!four) return null
    text = `${tail[1]}${((four[0] << 8) | four[1]).toString(16)}:${((four[2] << 8) | four[3]).toString(16)}`
  }
  const halves = text.split('::')
  const [head, end] = halves.map((half) => (half ? half.split(':') : []))
  const groups = [...head, ...(end ?? [])]
  if (halves.length > 2 || (end ? groups.length > 7 : groups.length !== 8) || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null
  const zeros = Array<string>(8 - groups.length).fill('0')
  return [...head, ...zeros, ...(end ?? [])].map((g) => parseInt(g, 16))
}

export function parseIp(text: string): Ip | null {
  const four = v4(text)
  if (four) return { bits: 32, value: number(four, 8n) }
  const six = v6(text)
  return six && { bits: 128, value: number(six, 16n) }
}

/** `10.0.0.0/8`, `2001:db8::/32`. An address alone is not a range. */
export function parseCidr(text: string): Cidr | null {
  const [address, length, extra] = text.split('/')
  const ip = parseIp(address)
  if (!ip || extra !== undefined || !/^(0|[1-9]\d{0,2})$/.test(length ?? '') || Number(length) > ip.bits) return null
  return { ...ip, prefix: Number(length) }
}

/** Whether `inner` is a smaller part of `outer`. */
export function within(inner: Cidr, outer: Cidr): boolean {
  const shift = BigInt(outer.bits - outer.prefix)
  return inner.bits === outer.bits && inner.prefix > outer.prefix && inner.value >> shift === outer.value >> shift
}
