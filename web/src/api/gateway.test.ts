import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetSockets, sockets } from '../../.storybook/kit/mockSocket.js'

const hello = { op: 'hello', server: { product: 'kubevirt-webgui' }, auth: { methods: ['token'] }, extensions: [], pluginUrls: [] }

let gateway: typeof import('./gateway').gateway
const socket = () => sockets.at(-1)!
const sent = () => socket().sent.map((frame) => JSON.parse(String(frame)))
const settle = () => vi.advanceTimersByTimeAsync(0)
/** What a promise came to, without waiting for it. */
const outcome = (promise: Promise<unknown>) => {
  const seen: { value?: unknown; error?: any } = {}
  promise.then((value) => (seen.value = value), (error) => (seen.error = error))
  return seen
}

async function open() {
  gateway.connect()
  await settle()
  socket().receive(hello)
  await settle()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  resetSockets()
  ;({ gateway } = await import('./gateway'))
})
afterEach(() => vi.useRealTimers())

describe('connecting', () => {
  it('knows its address, and is open once the server has said hello', async () => {
    expect(gateway.url()).toBe('ws://localhost:3000/ws')
    expect(gateway.url('/ws/console/abc')).toBe('ws://localhost:3000/ws/console/abc')
    vi.stubGlobal('location', { protocol: 'https:', host: 'kve.example.com' })
    expect(gateway.url()).toBe('wss://kve.example.com/ws')
    vi.unstubAllGlobals()
    gateway.connect()
    gateway.connect()
    expect(sockets).toHaveLength(1)
    const greeted = gateway.whenHello()
    expect(gateway.state.value).toBe('connecting')
    socket().receive(hello)
    expect(await greeted).toEqual(hello)
    expect(await gateway.whenHello()).toEqual(hello)
    expect(gateway.state.value).toBe('open')
  })

  it('tries again, less and less often, and starts over once it worked', async () => {
    await open()
    socket().drop()
    expect(gateway.state.value).toBe('closed')
    await vi.advanceTimersByTimeAsync(499)
    expect(sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)
    socket().drop()
    await vi.advanceTimersByTimeAsync(999)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    socket().receive(hello)
    await settle()
    socket().drop()
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(4)
  })

  it('does not wait for the next try when something is asked for', async () => {
    await open()
    socket().drop()
    void gateway.call('auth.whoami').catch(() => {})
    expect(sockets).toHaveLength(2)
    // The try that was planned finds it connected.
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(2)
    socket().drop()
    socket().drop()
    gateway.subscribe('tasks', {}, () => {})
    expect(sockets).toHaveLength(3)
  })

  it('ignores what is not a frame', async () => {
    await open()
    socket().receive('not json')
    socket().receive({ op: 'something new' })
    expect(gateway.state.value).toBe('open')
  })
})

describe('calls', () => {
  it('hands each answer to the call that asked', async () => {
    await open()
    const first = gateway.call('resource.get', { name: 'a' })
    const second = gateway.call('vm.start')
    const [a, b] = sent()
    expect(a).toMatchObject({ op: 'call', method: 'resource.get', params: { name: 'a' } })
    expect(b).toMatchObject({ op: 'call', method: 'vm.start', params: {} })
    const refusal = { code: 'Forbidden', status: 403, message: 'no' }
    socket().receive({ op: 'error', id: b.id, error: refusal })
    socket().receive({ op: 'result', id: a.id, result: 'the object' })
    await expect(first).resolves.toBe('the object')
    await expect(second).rejects.toEqual(refusal)
  })

  it('gives up after a minute, or when told', async () => {
    await open()
    const usual = outcome(gateway.call('vm.start'))
    const short = outcome(gateway.call('vm.screenshot', {}, { timeout: 20_000 }))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(short.error).toMatchObject({ code: 'Timeout', message: 'no answer from the server after 20s' })
    expect(usual.error).toBeUndefined()
    await vi.advanceTimersByTimeAsync(9_000)
    const { id } = sent()[1]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    socket().receive({ op: 'result', id, result: 'too late' })
    socket().receive({ op: 'error', id, error: { message: 'too late' } })
    expect(warn).toHaveBeenCalledOnce()
  })

  it('refuses what the server would end the connection over, and says how large it is', async () => {
    await open()
    // Two bytes a letter: it is the bytes that count.
    const large = outcome(gateway.call('resource.apply', { text: 'é'.repeat(800 * 1024) }))
    await settle()
    expect(large.error).toMatchObject({ code: 'TooLarge', message: 'this is too large to send: 1.6 MiB, where the server takes 1 MiB at most' })
    expect(sent()).toEqual([])
    expect(gateway.state.value).toBe('open')
  })

  it('waits for the session before it sends anything but the session call', async () => {
    let resumed!: () => void
    gateway.onOpen = () => new Promise((resolve) => (resumed = resolve))
    gateway.connect()
    await settle()
    socket().receive(hello)
    void gateway.call('auth.resume', {}, { immediate: true }).catch(() => {})
    void gateway.call('resource.list').catch(() => {})
    gateway.subscribe('tasks', {}, () => {})
    expect(sent().map((f) => f.method)).toEqual(['auth.resume'])
    resumed()
    await settle()
    expect(sent().map((f) => f.method ?? f.topic)).toEqual(['auth.resume', 'resource.list', 'tasks'])
  })
})

describe('subscriptions', () => {
  it('delivers events until closed, and says so to the server once', async () => {
    await open()
    const seen: unknown[] = []
    const sub = gateway.subscribe('watch', { resource: 'nodes' }, (event) => seen.push(event))
    expect(sent()).toEqual([{ id: sub.id, op: 'subscribe', topic: 'watch', params: { resource: 'nodes' } }])
    socket().receive({ op: 'event', id: sub.id, data: 1 })
    sub.close()
    sub.close()
    socket().receive({ op: 'event', id: sub.id, data: 2 })
    socket().receive({ op: 'end', id: sub.id })
    expect(seen).toEqual([1])
    expect(sent().filter((f) => f.op === 'unsubscribe')).toHaveLength(1)
  })

  it('come back by themselves after a lost connection, except the closed ones', async () => {
    await open()
    const kept = gateway.subscribe('tasks', {}, () => {})
    const closed = gateway.subscribe('watch', {}, () => {})
    socket().drop()
    closed.close()
    await vi.advanceTimersByTimeAsync(500)
    socket().receive(hello)
    await settle()
    expect(sent()).toEqual([{ id: kept.id, op: 'subscribe', topic: 'tasks', params: {} }])
  })

  it('tell why the server ended them', async () => {
    await open()
    const ended = vi.fn()
    const sub = gateway.subscribe('watch', {}, () => {}, ended)
    gateway.subscribe('tasks', {}, () => {})
    socket().receive({ op: 'end', id: sub.id, error: { code: 'Forbidden' } })
    expect(ended).toHaveBeenCalledWith({ code: 'Forbidden' })
    gateway.closeAllSubscriptions()
    expect(sent().filter((f) => f.op === 'unsubscribe')).toHaveLength(1)
  })

  it('are dropped quietly while there is no connection', async () => {
    await open()
    gateway.subscribe('tasks', {}, () => {})
    socket().drop()
    gateway.closeAllSubscriptions()
    await vi.advanceTimersByTimeAsync(500)
    socket().receive(hello)
    await settle()
    expect(sent()).toEqual([])
  })
})

it('measures how long the server takes', async () => {
  await open()
  await vi.advanceTimersByTimeAsync(20_000)
  const [ping] = sent()
  expect(ping.op).toBe('ping')
  await vi.advanceTimersByTimeAsync(12)
  socket().receive({ op: 'pong', id: ping.id, ts: 1 })
  socket().receive({ op: 'pong', id: 'of an older connection', ts: 1 })
  await settle()
  expect(gateway.latency.value).toBe(12)
})

it('passes on that the session has expired', async () => {
  await open()
  socket().receive({ op: 'session', state: 'expired' })
  gateway.onSessionExpired = vi.fn()
  socket().receive({ op: 'session', state: 'something else' })
  expect(gateway.onSessionExpired).not.toHaveBeenCalled()
  socket().receive({ op: 'session', state: 'expired' })
  expect(gateway.onSessionExpired).toHaveBeenCalledOnce()
})

it('reads a message out of anything thrown', async () => {
  const { errorMessage } = await import('./gateway')
  expect(errorMessage({ code: 'Forbidden', status: 403, message: 'no' })).toBe('no')
  expect(errorMessage(new Error('broken'))).toBe('broken')
  expect(errorMessage('plain')).toBe('plain')
})

describe('a call the person was told has failed', () => {
  it('is not sent after the connection comes back', async () => {
    const stop = outcome(gateway.call('vm.stop', { name: 'web-1' }))
    await settle()
    socket().drop()
    await settle()
    expect(stop.error).toMatchObject({ code: 'Disconnected' })
    await vi.advanceTimersByTimeAsync(500)
    socket().receive(hello)
    await settle()
    expect(sent()).toEqual([])
  })

  it('is not sent when it gave up waiting for the connection', async () => {
    const stop = outcome(gateway.call('vm.stop', { name: 'web-1' }, { timeout: 5000 }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(stop.error).toMatchObject({ code: 'Timeout' })
    socket().receive(hello)
    await settle()
    expect(sent()).toEqual([])
  })
})

describe('a connection lost while the session is being resumed', () => {
  it('leaves what is waiting for the connection that comes after it', async () => {
    const resumed: Array<() => void> = []
    gateway.onOpen = () => new Promise((resolve) => resumed.push(resolve))
    await open()
    socket().drop()
    gateway.subscribe('tasks', {}, () => {})
    const list = outcome(gateway.call('resource.list'))
    await settle()
    // The first connection's session answers late, before the second said hello.
    resumed[0]()
    await settle()
    expect(sent()).toEqual([])
    socket().receive(hello)
    await settle()
    expect(sent()).toEqual([])
    resumed[1]()
    await settle()
    expect(sent().map((f) => f.method ?? f.topic)).toEqual(['resource.list', 'tasks'])
    expect(list.error).toBeUndefined()
  })
})

it('says hello only once the session is known', async () => {
  let resumed!: () => void
  gateway.onOpen = () => new Promise((resolve) => (resumed = resolve))
  await open()
  const greeted = outcome(gateway.whenHello())
  await settle()
  expect(greeted.value).toBeUndefined()
  resumed()
  await settle()
  expect(greeted.value).toEqual(hello)
})

describe('a connection that has gone silent', () => {
  it('is replaced, and what the old one still says is ignored', async () => {
    const seen: unknown[] = []
    await open()
    const sub = gateway.subscribe('tasks', {}, (event) => seen.push(event))
    const old = socket()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(gateway.state.value).toBe('closed')
    expect(gateway.latency.value).toBeNull()
    old.receive({ op: 'event', id: sub.id, data: 'late' })
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(2)
    socket().receive(hello)
    await settle()
    expect(sent().map((f) => f.topic)).toEqual(['tasks'])
    expect(seen).toEqual([])
  })

  it('is not measured twice when it was lost anyway', async () => {
    await open()
    await vi.advanceTimersByTimeAsync(20_000)
    socket().drop()
    await vi.advanceTimersByTimeAsync(500)
    expect(sockets).toHaveLength(2)
  })
})

it('connects again when the session gave no answer, and asks for nothing without it', async () => {
  gateway.onOpen = vi.fn().mockRejectedValueOnce({ code: 'Timeout' }).mockResolvedValue(undefined)
  gateway.subscribe('tasks', {}, () => {})
  await open()
  expect(sent()).toEqual([])
  expect(gateway.state.value).toBe('closed')
  await vi.advanceTimersByTimeAsync(500)
  socket().receive(hello)
  await settle()
  expect(sent().map((f) => f.topic)).toEqual(['tasks'])
})

it('connects once more, not twice, when the connection was lost while it asked for the session', async () => {
  let fail!: (error: unknown) => void
  gateway.onOpen = () => new Promise((_, reject) => (fail = reject))
  await open()
  const lost = fail
  socket().drop()
  await vi.advanceTimersByTimeAsync(500)
  expect(sockets).toHaveLength(2)
  lost({ code: 'Disconnected' })
  await vi.advanceTimersByTimeAsync(5000)
  expect(sockets).toHaveLength(2)
})

it('can be told to connect afresh, at once', async () => {
  await open()
  const sub = gateway.subscribe('tasks', {}, () => {})
  gateway.reconnect()
  expect(sockets).toHaveLength(2)
  await settle()
  socket().receive(hello)
  await settle()
  expect(sent().map((f) => f.id)).toEqual([sub.id])
  await vi.advanceTimersByTimeAsync(500)
  expect(sockets).toHaveLength(2)
})
