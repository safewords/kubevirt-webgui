/** A made-up serial console: it echoes what is typed, and asks who is there after every Enter. */
import type { MockSocket } from '../../../.storybook/kit/mockSocket.js'

export function serialServer(socket: MockSocket) {
  const typed: string[] = []
  const say = (text: string) => socket.readyState === 1 && socket.receive(new TextEncoder().encode(text).buffer)
  socket.send = (data) => {
    socket.sent.push(data)
    const text = new TextDecoder().decode(data as Uint8Array)
    typed.push(text)
    say(text.replace(/\r/g, '\r\nweb-1 login: '))
  }
  return { say, typed: () => typed.join('') }
}
