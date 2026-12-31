/** A made-up VNC server: RFB 3.8 as far as noVNC needs it, and one picture of a login prompt. */
import type { MockSocket } from '../../../.storybook/kit/mockSocket.js'

const WIDTH = 320
const HEIGHT = 200
const NAME = 'web-1'
const text = (value: string) => [...new TextEncoder().encode(value)]
const u16 = (value: number) => [value >> 8, value & 255]
const u32 = (value: number) => [0, 0, ...u16(value)]

/** The whole screen as one raw rectangle. */
function picture() {
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#000'
  context.fillRect(0, 0, WIDTH, HEIGHT)
  context.fillStyle = '#ccc'
  context.font = '14px monospace'
  context.fillText(`${NAME} login:`, 10, 24)
  return [0, 0, ...u16(1), ...u16(0), ...u16(0), ...u16(WIDTH), ...u16(HEIGHT), ...u32(0), ...context.getImageData(0, 0, WIDTH, HEIGHT).data]
}

/** How long a message of the client is, by its type. */
const LENGTHS: Record<number, (message: number[]) => number> = {
  0: () => 20,
  2: (m) => 4 + 4 * ((m[2] << 8) | m[3]),
  3: () => 10,
  4: () => 8,
  5: () => 6,
  6: (m) => 8 + ((m[6] << 8) | m[7]),
}

export interface Guest {
  /** The keys as the guest hears them: `[keysym, down]`. */
  keys: Array<[keysym: number, down: boolean]>
  /** What was typed: the keysyms that went down. */
  typed(): number[]
}

/** Answer on this socket. `refuse` is the reason given in place of a session. */
export function vncServer(socket: MockSocket, { refuse }: { refuse?: string } = {}): Guest {
  const keys: Guest['keys'] = []
  let inbox: number[] = []
  let drawn = false
  const say = (bytes: number[]) => socket.readyState === 1 && socket.receive(Uint8Array.from(bytes).buffer)
  const take = (count: number) => (inbox.length >= count ? inbox.splice(0, count) : null)

  // Each step waits for the client's part, and says whether it got it.
  const session = () => {
    const length = inbox.length > 3 && LENGTHS[inbox[0]](inbox)
    const message = length && take(length)
    if (!message) return false
    if (message[0] === 4) keys.push([((message[4] << 24) | (message[5] << 16) | (message[6] << 8) | message[7]) >>> 0, message[1] === 1])
    if (message[0] === 3 && !drawn) {
      drawn = true
      say(picture())
    }
    return true
  }
  const steps = [
    () => take(12) && (say(refuse !== undefined ? [0, ...u32(refuse.length), ...text(refuse)] : [1, 1]), true),
    () => take(1) && (say(u32(0)), true),
    () => take(1) && (say([...u16(WIDTH), ...u16(HEIGHT), 32, 24, 0, 1, ...u16(255), ...u16(255), ...u16(255), 0, 8, 16, 0, 0, 0, ...u32(NAME.length), ...text(NAME)]), true),
  ]

  socket.send = (data) => {
    socket.sent.push(data)
    inbox = inbox.concat([...(data as Uint8Array)])
    // Later, as over a network: the client is still in the middle of its own step.
    queueMicrotask(() => {
      while (steps.length ? steps[0]() && steps.shift() : session());
    })
  }
  const greet = () => say(text('RFB 003.008\n'))
  if (socket.readyState === 1) greet()
  else socket.addEventListener('open', greet)

  return { keys, typed: () => keys.filter(([, down]) => down).map(([keysym]) => keysym) }
}
