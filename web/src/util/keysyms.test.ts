import { expect, it } from 'vitest'
import { keysymsFor } from './keysyms'

it.each([
  ['Ab1 é', [0x41, 0x62, 0x31, 0x20, 0xe9]],
  ['€😀', [0x010020ac, 0x0101f600]],
  ['a\nb', [0x61, 0xff0d, 0x62]],
  ['', []],
])('%j is typed key by key', (text, keysyms) => {
  expect(keysymsFor(text)).toEqual(keysyms)
})

it('presses Enter once for a line end copied on Windows', () => {
  expect(keysymsFor('a\r\nb\rc')).toEqual([0x61, 0xff0d, 0x62, 0xff0d, 0x63])
})

it('presses Tab for a tab, and nothing for a character without a key', () => {
  expect(keysymsFor('\ta\u0000\u001b\u007f\u0085b')).toEqual([0xff09, 0x61, 0x62])
})
