/** Text as the X11 keysyms a VNC server is told. */
const RETURN = 0xff0d
const TAB = 0xff09

export function keysymsFor(text: string): number[] {
  return [...text.replace(/\r\n?/g, '\n')].flatMap((char) => {
    const code = char.codePointAt(0)!
    if (char === '\n') return RETURN
    if (char === '\t') return TAB
    // No key types a control character.
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return []
    return code < 0x100 ? code : 0x01000000 + code
  })
}
