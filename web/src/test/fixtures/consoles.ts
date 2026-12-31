/**
 * The server's end of `/ws/console/…`, for stories and tests. A console first
 * asks for a ticket, then opens the socket the ticket names:
 *
 *     parameters: { app: { gateway: consoleTicket } }
 *     await waitFor(() => expect(consoles()).toHaveLength(1))
 *     const guest = vncServer(consoles()[0])      // or serialServer
 *     consoles()[0].close(1000, 'console closed') // the server hangs up
 *     consoles()[0].drop()                        // the network is gone
 */
import '../gateway'
import { sockets, type MockSocket } from '../../../.storybook/kit/mockSocket.js'
import type { Answer } from '../gateway'

const isConsole = (url: string | URL) => new URL(url, location.href).pathname.startsWith('/ws/console/')

/** Every console opened in this story, the first one first. */
export const consoles = () => sockets.filter(({ url }) => isConsole(url))

export const ticket: Answer = ({ params: { kind, name } }) => ({ ticket: 'one-time', path: `/ws/console/${kind}-of-${name}` })
export const consoleTicket = { 'console.ticket': ticket }

const Mock = globalThis.WebSocket
globalThis.WebSocket = new Proxy(Mock, {
  construct(target, args: [string, string?]) {
    const socket = new target(...args)
    if (isConsole(args[0])) likeABrowser(socket as unknown as MockSocket)
    return socket
  },
})

/** noVNC insists on every property of a WebSocket, and on a close that is told of afterwards. */
function likeABrowser(socket: MockSocket) {
  const finish = socket.close.bind(socket)
  Object.assign(socket, {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    close(code?: number, reason?: string) {
      if (socket.readyState > 1) return
      socket.readyState = 2
      setTimeout(() => finish(code, reason))
    },
  })
}
