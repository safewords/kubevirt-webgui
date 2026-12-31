import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { gateway, type Hello } from '@/api/gateway'
import { page } from '@/services/page'
import { useSession } from './session'

const HOUR = 3600
const seconds = () => Math.floor(Date.now() / 1000)
const ada = { username: 'system:serviceaccount:virtual-machines:ada', uid: '1', groups: [], homeNamespace: 'virtual-machines' }
const grace = { username: 'grace@example.com', uid: '2', groups: [] }
const refused = { code: 'Unauthorized', status: 401, message: 'the ticket is invalid; sign in again' }
const unanswered = { code: 'Timeout', status: 0, message: 'no answer from the server after 15s' }

let pinia: Pinia
let call: MockInstance<typeof gateway.call>
let go: MockInstance<typeof page.go>

const greet = (auth: Partial<Hello['auth']> = {}) => (gateway.hello.value = { server: { product: 'x' }, auth: { methods: ['token'], ...auth } } as Hello)
const store = (ticket = 'stored', expires = seconds() + 8 * HOUR) => localStorage.setItem('kve.ticket', JSON.stringify({ ticket, expires }))
const stored = () => JSON.parse(localStorage.getItem('kve.ticket') ?? 'null')?.ticket ?? null
const session = (user: object = ada, extra: object = {}) => ({ user, expires: seconds() + 8 * HOUR, ...extra })
const asked = () => call.mock.calls.map(([method, params]) => [method, params])
/** An answer that comes when the test says so. */
function answerLater() {
  let answer!: (value: unknown) => void
  let fail!: (error: unknown) => void
  call.mockReturnValueOnce(new Promise((resolve, reject) => ((answer = resolve), (fail = reject))))
  return { answer, fail }
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  gateway.state.value = 'open'
  greet()
  call = vi.spyOn(gateway, 'call').mockResolvedValue(session())
  go = vi.spyOn(page, 'go').mockImplementation(() => {})
  history.replaceState(null, '', '/n/vm/lab/web-1/hardware?tab=1')
})
afterEach(() => {
  disposePinia(pinia)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  gateway.hello.value = null
  gateway.state.value = 'closed'
})

describe('signing in', () => {
  it('keeps the ticket, never the token', async () => {
    const s = useSession()
    await s.resume()
    expect(s.status).toBe('anonymous')
    expect(call).not.toHaveBeenCalled()
    call.mockResolvedValueOnce(session(ada, { ticket: 'fresh' }))
    await s.login('the token')
    expect(asked()).toEqual([['auth.login', { token: 'the token' }]])
    expect([s.status, s.displayName, stored()]).toEqual(['authenticated', 'ada@virtual-machines', 'fresh'])
    expect(JSON.stringify(localStorage)).not.toContain('the token')
  })

  it('as the server itself', async () => {
    call.mockResolvedValueOnce(session(grace, { ticket: 'fresh' }))
    const s = useSession()
    await s.loginAsServer()
    expect(asked()).toEqual([['auth.login', { method: 'server' }]])
    expect(s.displayName).toBe('grace@example.com')
  })

  it('hands a refusal to the screen that asked', async () => {
    call.mockRejectedValueOnce(refused)
    const s = useSession()
    await expect(s.login('wrong')).rejects.toBe(refused)
    expect([s.status, s.displayName]).toEqual(['starting', ''])
  })

  it('lasts as long as the tab when nothing can be stored', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    call.mockResolvedValueOnce(session(ada, { ticket: 'fresh' }))
    const s = useSession()
    await s.login('the token')
    await s.resume()
    expect(asked().at(-1)).toEqual(['auth.resume', { ticket: 'fresh' }])
  })
})

describe('coming back', () => {
  it('uses the stored ticket, before anything else is sent', async () => {
    store()
    const s = useSession()
    await s.resume()
    expect(call).toHaveBeenCalledWith('auth.resume', { ticket: 'stored' }, { immediate: true, timeout: 15000 })
    expect([s.status, stored()]).toEqual(['authenticated', 'stored'])
  })

  it.each(['not json', '{}', JSON.stringify({ ticket: 'old', expires: 1 })])('takes %s for no ticket', async (raw) => {
    localStorage.setItem('kve.ticket', raw)
    await useSession().resume()
    expect(useSession().status).toBe('anonymous')
    expect(call).not.toHaveBeenCalled()
  })

  it('asks to sign in when the ticket is refused', async () => {
    store()
    call.mockRejectedValueOnce(refused)
    const s = useSession()
    await s.resume()
    expect([s.status, stored(), s.lastError]).toEqual(['anonymous', null, null])
    // The page has shown nothing yet: the router takes it from here.
    expect(go).not.toHaveBeenCalled()
  })

  it.each([unanswered, { code: 'Disconnected', status: 0, message: 'lost' }])('keeps the ticket when there is no answer, and lets the connection try again', async (error) => {
    store()
    call.mockRejectedValueOnce(error)
    const s = useSession()
    await expect(s.resume()).rejects.toBe(error)
    expect([s.status, stored()]).toEqual(['starting', 'stored'])
  })
})

describe('a session that ends while the page is in use', () => {
  it('goes to the sign-in screen, and says where to come back to', async () => {
    store()
    const s = useSession()
    await s.resume()
    s.expired()
    s.expired()
    expect(go).toHaveBeenCalledOnce()
    expect(go).toHaveBeenCalledWith('/login?expired=1&next=%2Fn%2Fvm%2Flab%2Fweb-1%2Fhardware%3Ftab%3D1')
    expect([s.status, s.user, stored()]).toEqual(['anonymous', null, null])
  })

  it('goes there too when the server no longer takes the ticket after a reconnect', async () => {
    store()
    const s = useSession()
    await s.resume()
    call.mockRejectedValueOnce(refused)
    await s.resume()
    expect(go).toHaveBeenCalledOnce()
    expect(s.status).toBe('anonymous')
  })

  it('leaves the newer ticket of another tab alone', async () => {
    store()
    const s = useSession()
    await s.resume()
    store('renewed in another tab')
    s.expired()
    expect(stored()).toBe('renewed in another tab')
  })
})

describe('renewing', () => {
  it('happens in the last hour', async () => {
    store()
    const s = useSession()
    await s.resume()
    call.mockClear()
    await vi.advanceTimersByTimeAsync(6.9 * HOUR * 1000)
    expect(call).not.toHaveBeenCalled()
    call.mockRejectedValueOnce(unanswered)
    await vi.advanceTimersByTimeAsync(0.2 * HOUR * 1000)
    expect(asked()[0]).toEqual(['auth.renew', undefined])
    expect(s.status).toBe('authenticated')
    expect(asked()).toHaveLength(2)
  })

  it('comes in time for a short session', async () => {
    store()
    call.mockResolvedValueOnce({ user: ada, expires: seconds() + 300 })
    await useSession().resume()
    call.mockResolvedValueOnce(session(ada, { ticket: 'renewed' }))
    await vi.advanceTimersByTimeAsync(299_000)
    expect(asked().at(-1)![0]).toBe('auth.renew')
    expect(stored()).toBe('renewed')
  })
})

describe('an answer that comes too late', () => {
  it('does not sign someone back in who has signed out', async () => {
    store()
    const s = useSession()
    await s.resume()
    const renewal = answerLater()
    await vi.advanceTimersByTimeAsync(7.1 * HOUR * 1000)
    expect(asked().at(-1)![0]).toBe('auth.renew')
    await s.logout()
    renewal.answer(session(ada, { ticket: 'renewed' }))
    await vi.advanceTimersByTimeAsync(0)
    expect([s.status, stored()]).toEqual(['anonymous', null])
  })

  it('does not put the last person in the place of the one who just signed in', async () => {
    store()
    const old = answerLater()
    const s = useSession()
    const resuming = s.resume()
    call.mockResolvedValueOnce(session(grace, { ticket: 'of grace' }))
    await s.login('the token of grace')
    old.answer(session(ada))
    await resuming
    expect([s.displayName, stored()]).toEqual(['grace@example.com', 'of grace'])
  })

  it('does not sign out the one who just signed in either', async () => {
    store()
    const old = answerLater()
    const s = useSession()
    const resuming = s.resume()
    call.mockResolvedValueOnce(session(grace, { ticket: 'of grace' }))
    await s.login('the token of grace')
    old.fail(refused)
    await resuming
    expect([s.status, stored()]).toEqual(['authenticated', 'of grace'])
  })

  it('is no sign-in when another began meanwhile', async () => {
    const first = answerLater()
    const s = useSession()
    const signingIn = s.login('the token of ada')
    call.mockResolvedValueOnce(session(grace, { ticket: 'of grace' }))
    await s.login('the token of grace')
    first.answer(session(ada, { ticket: 'of ada' }))
    await signingIn
    expect(s.displayName).toBe('grace@example.com')
  })
})

describe('signing out', () => {
  it('forgets everything and loads the sign-in screen, whatever the server says', async () => {
    store()
    const s = useSession()
    await s.resume()
    const close = vi.spyOn(gateway, 'closeAllSubscriptions')
    call.mockRejectedValueOnce(unanswered)
    store('renewed in another tab')
    await s.logout()
    expect(asked().at(-1)).toEqual(['auth.logout', {}])
    expect(close).toHaveBeenCalled()
    expect([s.status, s.user, stored()]).toEqual(['anonymous', null, null])
    expect(go).toHaveBeenCalledWith('/login')
  })
})

describe('with open access', () => {
  beforeEach(() => void greet({ open: true }))

  it('signs in as the server by itself', async () => {
    const s = useSession()
    await s.resume()
    expect(call).toHaveBeenCalledWith('auth.login', { method: 'server' }, { immediate: true, timeout: 15000 })
    expect([s.status, s.open]).toEqual(['authenticated', true])
  })

  it('also when an old ticket is refused', async () => {
    store()
    call.mockRejectedValueOnce(refused)
    const s = useSession()
    await s.resume()
    expect(asked().map(([method]) => method)).toEqual(['auth.resume', 'auth.login'])
    expect(s.status).toBe('authenticated')
  })

  it('says why it could not', async () => {
    call.mockRejectedValueOnce({ code: 'Forbidden', status: 403, message: 'disabled' })
    const s = useSession()
    await s.resume()
    expect([s.status, s.lastError]).toEqual(['anonymous', 'disabled'])
    call.mockRejectedValueOnce(unanswered)
    await expect(s.resume()).rejects.toBe(unanswered)
  })

  it('starts over on a new connection when the session expires, and stays on the page', async () => {
    const reconnect = vi.spyOn(gateway, 'reconnect').mockImplementation(() => {})
    const s = useSession()
    await s.resume()
    s.expired()
    expect(reconnect).toHaveBeenCalledOnce()
    expect(go).not.toHaveBeenCalled()
  })
})

describe('behind the server\'s own sign-in page', () => {
  let request: ReturnType<typeof vi.fn>
  const requested = () => request.mock.calls.map(([url, init]) => [url, init.method ?? 'GET', init.body])
  beforeEach(() => {
    greet({ required: true })
    request = vi.fn(async () => Response.json({ ticket: 'from the cookie', expires: seconds() + HOUR }))
    vi.stubGlobal('fetch', request)
  })

  it('resumes from its cookie', async () => {
    await useSession().resume()
    expect(asked()).toEqual([['auth.resume', { ticket: 'from the cookie' }]])
  })

  it.each([
    ['no session', () => Promise.resolve(new Response(null, { status: 401 }))],
    ['an empty answer', () => Promise.resolve(Response.json({}))],
    ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is not signed in with %s', async (_, answer) => {
    request.mockImplementation(answer)
    await useSession().resume()
    expect(useSession().status).toBe('anonymous')
  })

  it('hands a new ticket back, and clears the cookie last when signing out', async () => {
    let kept!: () => void
    request.mockImplementationOnce(() => new Promise((_resolve, reject) => (kept = () => reject(new TypeError('Failed to fetch')))))
    call.mockResolvedValueOnce(session(ada, { ticket: 'fresh' }))
    const s = useSession()
    await s.login('the token')
    expect(requested()).toEqual([['/auth/session', 'POST', '{"ticket":"fresh"}']])
    const leaving = s.logout()
    await vi.advanceTimersByTimeAsync(0)
    expect(requested()).toHaveLength(1)
    kept()
    await leaving
    expect(requested()[1]).toEqual(['/auth/logout', 'POST', undefined])
    expect(go).toHaveBeenCalledExactlyOnceWith('/')
  })

  it('goes to that page when the session expires, which comes back here', async () => {
    const s = useSession()
    await s.resume()
    request.mockRejectedValue(new TypeError('Failed to fetch'))
    s.expired()
    await vi.advanceTimersByTimeAsync(0)
    expect(go).toHaveBeenCalledExactlyOnceWith('/n/vm/lab/web-1/hardware?tab=1')
  })

  it('notices an expired session by itself, since the server refuses the connection', async () => {
    call.mockResolvedValueOnce({ user: ada, expires: seconds() + HOUR })
    call.mockRejectedValue(unanswered)
    const s = useSession()
    await s.resume()
    gateway.state.value = 'closed'
    await vi.advanceTimersByTimeAsync(0)
    expect(s.status).toBe('authenticated')
    gateway.state.value = 'connecting'
    await vi.advanceTimersByTimeAsync(HOUR * 1000)
    gateway.state.value = 'closed'
    await vi.advanceTimersByTimeAsync(0)
    expect(s.status).toBe('anonymous')
    expect(go).toHaveBeenCalledOnce()
  })
})
