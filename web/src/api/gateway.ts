/**
 * The browser end of `/ws` — every action the GUI takes goes through here.
 *
 * - `call(method, params)` sends one request and resolves with its result.
 * - `subscribe(topic, params, onEvent)` streams events until closed.
 *
 * The socket reconnects on its own. After a reconnect the session is resumed
 * from the stored ticket and every live subscription is re-established, so a
 * screen never needs to know the connection dropped.
 */
import { ref, shallowRef } from 'vue'

export interface RpcError {
  code: string
  status: number
  message: string
}

export interface ExtensionManifest {
  id: string
  name: string
  version: string
  description: string
  requires: string[]
  methods: string[]
  topics: string[]
}

export interface Hello {
  server: { name: string; version: string; product: string; cluster: string }
  /**
   * `required`: the server's sign-in gate (`AUTH_REQUIRED`) is up.
   * `open`: open access (`AUTH_REQUIRED=false`) — sign in as the server, no screen.
   * See `stores/session.ts`.
   */
  auth: { methods: string[]; required?: boolean; open?: boolean }
  extensions: ExtensionManifest[]
  pluginUrls: string[]
}

export type ConnectionState = 'connecting' | 'open' | 'closed'

interface Pending {
  resolve: (value: any) => void
  reject: (error: RpcError) => void
  timer: ReturnType<typeof setTimeout>
}

interface Sub {
  id: string
  topic: string
  params: unknown
  onEvent: (data: any) => void
  onEnd?: (error?: RpcError) => void
  closed: boolean
}

export interface Subscription {
  readonly id: string
  close(): void
}

export function isRpcError(e: unknown): e is RpcError {
  return typeof e === 'object' && e !== null && 'code' in e && 'message' in e
}

export function errorMessage(e: unknown): string {
  if (isRpcError(e)) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}

/** The most the server takes in one message. It ends the connection of a browser that sends more. */
const MAX_FRAME_BYTES = 1024 * 1024

class Gateway {
  readonly state = ref<ConnectionState>('closed')
  readonly hello = shallowRef<Hello | null>(null)
  readonly latency = ref<number | null>(null)

  private socket: WebSocket | null = null
  private seq = 0
  private pending = new Map<string, Pending>()
  private subs = new Map<string, Sub>()
  /** What waits for the connection, by id: a call that gives up takes its frame along. */
  private queue = new Map<string, object>()
  private attempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | undefined
  private helloWaiters: Array<(hello: Hello) => void> = []

  /** Runs after every (re)connection, before queued frames are flushed. If it throws, the connection is made again. */
  onOpen: (() => Promise<void>) | null = null
  /** The server reports the session has expired. */
  onSessionExpired: (() => void) | null = null

  private ready = false

  url(path = '/ws'): string {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${location.host}${path}`
  }

  connect() {
    if (this.socket && this.state.value !== 'closed') return
    this.state.value = 'connecting'
    this.ready = false
    const socket = new WebSocket(this.url())
    this.socket = socket

    socket.onmessage = (event) => {
      if (this.socket === socket) void this.receive(socket, event.data)
    }
    socket.onclose = () => {
      if (this.socket === socket) this.lost()
    }
  }

  private lost() {
    this.socket = null
    this.ready = false
    this.state.value = 'closed'
    this.latency.value = null
    clearInterval(this.pingTimer)
    this.queue.clear()
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject({ code: 'Disconnected', status: 0, message: 'the connection to the server was lost' })
      this.pending.delete(id)
    }
    this.scheduleReconnect()
  }

  /** Give this connection up. A dead one can take minutes to close, so nothing waits for that. */
  private abandon() {
    const socket = this.socket!
    this.lost()
    socket.close()
  }

  /** Start over on a new connection: the session is resumed and every subscription made again. */
  reconnect() {
    this.abandon()
    this.connect()
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return
    const delay = Math.min(15000, 500 * 2 ** Math.min(this.attempts, 5))
    this.attempts++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, delay)
  }

  /** Resolves once the server has said hello and the session, if there is one, is back. */
  whenHello(): Promise<Hello> {
    if (this.hello.value && this.ready) return Promise.resolve(this.hello.value)
    return new Promise((resolve) => this.helloWaiters.push(resolve))
  }

  private async receive(socket: WebSocket, raw: string) {
    let frame: any
    try {
      frame = JSON.parse(raw)
    } catch {
      return
    }

    switch (frame.op) {
      case 'hello': {
        this.attempts = 0
        this.hello.value = frame as Hello
        this.state.value = 'open'
        // Sign-in is resumed before anything else is sent, so a subscription
        // restored after a reconnect does not race its own authentication.
        try {
          await this.onOpen?.()
        } catch {
          // Whether there is a session is not known. Try again from the start.
          if (this.socket === socket) this.abandon()
        }
        // Lost meanwhile: what waits is for the connection that follows.
        if (this.socket !== socket) return
        this.ready = true
        for (const queued of this.queue.values()) socket.send(JSON.stringify(queued))
        this.queue.clear()
        for (const sub of this.subs.values()) this.sendSubscribe(sub)
        for (const waiter of this.helloWaiters.splice(0)) waiter(frame as Hello)
        this.startPing()
        break
      }
      case 'result':
      case 'error': {
        const pending = this.pending.get(frame.id)
        if (!pending) {
          if (frame.op === 'error') console.warn('gateway error', frame.error)
          return
        }
        this.pending.delete(frame.id)
        clearTimeout(pending.timer)
        if (frame.op === 'result') pending.resolve(frame.result)
        else pending.reject(frame.error)
        break
      }
      case 'event': {
        const sub = this.subs.get(frame.id)
        if (sub && !sub.closed) sub.onEvent(frame.data)
        break
      }
      case 'end': {
        const sub = this.subs.get(frame.id)
        if (sub && !sub.closed) {
          this.subs.delete(frame.id)
          sub.closed = true
          sub.onEnd?.(frame.error)
        }
        break
      }
      case 'pong': {
        const pending = this.pending.get(frame.id)
        if (pending) {
          this.pending.delete(frame.id)
          clearTimeout(pending.timer)
          pending.resolve(frame)
        }
        break
      }
      case 'session': {
        if (frame.state === 'expired') this.onSessionExpired?.()
        break
      }
    }
  }

  private startPing() {
    this.pingTimer = setInterval(async () => {
      const started = performance.now()
      try {
        await this.raw('ping', {}, 10000)
        this.latency.value = Math.round(performance.now() - started)
      } catch (error) {
        // No answer although nothing closed: a laptop that slept, a router that forgot.
        if ((error as RpcError).code === 'Timeout') this.abandon()
      }
    }, 20000)
  }

  private send(frame: { id: string; op: string; [key: string]: unknown }, immediate = false) {
    if (this.socket && this.state.value === 'open' && (this.ready || immediate)) this.socket.send(JSON.stringify(frame))
    else this.queue.set(frame.id, frame)
  }

  private raw(op: string, extra: object, timeout: number, immediate = false): Promise<any> {
    const id = `c${++this.seq}`
    const frame = { id, op, ...extra }
    const size = new TextEncoder().encode(JSON.stringify(frame)).length
    if (size > MAX_FRAME_BYTES) {
      const message = `this is too large to send: ${(size / MAX_FRAME_BYTES).toFixed(1)} MiB, where the server takes 1 MiB at most`
      return Promise.reject({ code: 'TooLarge', status: 413, message } satisfies RpcError)
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.queue.delete(id)
        reject({ code: 'Timeout', status: 0, message: `no answer from the server after ${timeout / 1000}s` })
      }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      this.send(frame, immediate)
    })
  }

  /** Call a method. */
  call<T = any>(method: string, params: object = {}, options: { timeout?: number; immediate?: boolean } = {}): Promise<T> {
    if (!this.socket && this.state.value === 'closed') this.connect()
    return this.raw('call', { method, params }, options.timeout ?? 60000, options.immediate)
  }

  private sendSubscribe(sub: Sub) {
    this.send({ id: sub.id, op: 'subscribe', topic: sub.topic, params: sub.params })
  }

  /** Subscribe to a topic. The subscription survives reconnects. */
  subscribe(topic: string, params: object, onEvent: (data: any) => void, onEnd?: (error?: RpcError) => void): Subscription {
    const sub: Sub = { id: `s${++this.seq}`, topic, params, onEvent, onEnd, closed: false }
    this.subs.set(sub.id, sub)
    if (this.state.value === 'open' && this.ready) this.sendSubscribe(sub)
    else if (this.state.value === 'closed' && !this.socket) this.connect()
    return {
      id: sub.id,
      close: () => {
        if (sub.closed) return
        sub.closed = true
        this.subs.delete(sub.id)
        if (this.socket && this.state.value === 'open') this.send({ id: sub.id, op: 'unsubscribe' })
      },
    }
  }

  /** Drop every subscription (on sign-out). */
  closeAllSubscriptions() {
    for (const sub of [...this.subs.values()]) {
      sub.closed = true
      this.subs.delete(sub.id)
      if (this.socket && this.state.value === 'open') this.send({ id: sub.id, op: 'unsubscribe' })
    }
  }
}

export const gateway = new Gateway()
