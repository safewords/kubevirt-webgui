import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { gateway, type Hello, type RpcError } from '@/api/gateway'
import type { UserInfo } from '@/api/types'
import { page } from '@/services/page'

const TICKET_KEY = 'kve.ticket'
const HOUR = 60 * 60 * 1000

interface StoredTicket {
  ticket: string
  expires: number
}

function readTicket(): StoredTicket | null {
  try {
    const raw = localStorage.getItem(TICKET_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredTicket
    if (!parsed.ticket || parsed.expires * 1000 < Date.now()) return null
    return parsed
  } catch {
    return null
  }
}

function writeTicket(ticket: StoredTicket | null) {
  try {
    if (ticket) localStorage.setItem(TICKET_KEY, JSON.stringify(ticket))
    else localStorage.removeItem(TICKET_KEY)
  } catch {
    /* storage unavailable: the session lasts as long as the tab */
  }
}

/** Forget one ticket, not a newer one that another tab stored since. */
function dropTicket(ticket: string | undefined) {
  if (readTicket()?.ticket === ticket) writeTicket(null)
}

/**
 * With `AUTH_REQUIRED` the server serves nothing until a session cookie is set
 * by its own sign-in page. That cookie holds the same ticket the gateway uses,
 * so: resume from it instead of asking for the token again, hand every new
 * ticket back so the cookie lasts as long as the session, and clear it on
 * sign-out. Without the gate none of this runs.
 */
const gate = {
  up: () => gateway.hello.value?.auth.required === true,
  async ticket(): Promise<StoredTicket | null> {
    try {
      const response = await fetch('/auth/ticket', { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) return null
      const body = (await response.json()) as StoredTicket
      return body.ticket ? body : null
    } catch {
      return null
    }
  },
  kept: Promise.resolve() as Promise<unknown>,
  keep(ticket: string) {
    gate.kept = fetch('/auth/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket }),
    }).catch(() => {
      /* the cookie runs out on its own; the next page load asks again */
    })
  },
  async leave(to: string) {
    // Not before the last ticket was handed over: that would set the cookie again.
    await gate.kept
    try {
      await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' })
    } catch {
      /* a stale cookie is refused anyway once the ticket expires */
    }
    // The gate's own sign-in page, not this app's: nothing loads without it.
    page.go(to)
  },
}

/** `AUTH_REQUIRED=false`: the server lets everyone in as its own identity. */
const openAccess = () => gateway.hello.value?.auth.open === true

export const useSession = defineStore('session', () => {
  const status = ref<'starting' | 'anonymous' | 'authenticated'>('starting')
  const user = ref<UserInfo | null>(null)
  const expires = ref<number>(0)
  const hello = computed<Hello | null>(() => gateway.hello.value)
  const lastError = ref<string | null>(null)
  let memoryTicket: StoredTicket | null = null
  let renewTimer: ReturnType<typeof setInterval> | undefined
  /** Moves on with every sign-in, resume and sign-out. An answer to an older one came too late to count. */
  let turn = 0

  function adopt(result: { user: UserInfo; expires: number; ticket?: string }) {
    user.value = result.user
    expires.value = result.expires
    if (result.ticket) {
      memoryTicket = { ticket: result.ticket, expires: result.expires }
      writeTicket(memoryTicket)
      if (gate.up()) gate.keep(result.ticket)
    }
    status.value = 'authenticated'
    scheduleRenew()
  }

  function forget() {
    turn++
    clearInterval(renewTimer)
    memoryTicket = null
    user.value = null
    status.value = 'anonymous'
  }

  /** Renew well before expiry, which also re-checks the token is still valid. */
  function scheduleRenew() {
    clearInterval(renewTimer)
    const remaining = () => expires.value * 1000 - Date.now()
    renewTimer = setInterval(async () => {
      if (remaining() > HOUR) return
      const mine = turn
      try {
        const result = await gateway.call('auth.renew')
        if (mine === turn) adopt(result)
      } catch {
        /* leave it to expire; the server will say so */
      }
    }, Math.min(HOUR / 12, Math.max(HOUR / 60, remaining() / 2)))
  }

  /** The session is over although nobody signed out. */
  function ended(ticket: string | undefined, message: string | null) {
    const inUse = status.value === 'authenticated'
    dropTicket(ticket)
    forget()
    lastError.value = message
    // On the first page the router shows the sign-in screen by itself.
    if (!inUse) return
    const here = window.location.pathname + window.location.search
    if (gate.up()) void gate.leave(here)
    else page.go(`/login?${new URLSearchParams({ expired: '1', next: here })}`)
  }

  async function signIn(credential: object, options?: { immediate: boolean; timeout: number }) {
    const mine = ++turn
    const result = await gateway.call('auth.login', credential, options)
    if (mine === turn) adopt(result)
  }

  /**
   * Called by the gateway after every (re)connection. Throws when the server
   * gave no answer, so that the gateway connects again.
   */
  async function resume() {
    // `immediate`: this runs inside the gateway's onOpen, before queued calls
    // are flushed. A queued call would wait for itself until it timed out.
    const options = { immediate: true, timeout: 15000 }
    const unanswered = (error: RpcError) => error.code === 'Disconnected' || error.code === 'Timeout'
    const mine = ++turn

    const stored = memoryTicket ?? readTicket() ?? (gate.up() ? await gate.ticket() : null)
    if (stored) {
      try {
        const result = await gateway.call('auth.resume', { ticket: stored.ticket }, options)
        if (mine !== turn) return
        memoryTicket = stored
        return adopt(result)
      } catch (e) {
        if (mine !== turn) return
        if (unanswered(e as RpcError)) throw e
      }
    }
    if (!openAccess()) return ended(stored?.ticket, null)

    // Open access: nobody signs in; everyone is the server's identity.
    try {
      await signIn({ method: 'server' }, options)
    } catch (e) {
      if (unanswered(e as RpcError)) throw e
      ended(stored?.ticket, (e as RpcError).message)
    }
  }

  async function login(token: string) {
    lastError.value = null
    await signIn({ token })
  }

  async function loginAsServer() {
    lastError.value = null
    await signIn({ method: 'server' })
  }

  async function logout() {
    try {
      await gateway.call('auth.logout', {}, { timeout: 5000 })
    } catch {
      /* signing out locally is what matters */
    }
    gateway.closeAllSubscriptions()
    forget()
    writeTicket(null)
    if (gate.up()) await gate.leave('/')
    else page.go('/login')
  }

  function expired() {
    if (status.value !== 'authenticated') return
    if (!openAccess()) return ended(memoryTicket?.ticket, 'Your session has expired. Please sign in again.')
    // There is nobody to ask. The connection is made again because signing in
    // ends the subscriptions of the old session without a word.
    dropTicket(memoryTicket?.ticket)
    memoryTicket = null
    gateway.reconnect()
  }

  // The gate refuses a connection without a session, so the server cannot say
  // that it has expired.
  watch(gateway.state, (state) => {
    if (state === 'closed' && gate.up() && expires.value * 1000 <= Date.now()) expired()
  })

  const displayName = computed(() => {
    const name = user.value?.username ?? ''
    const sa = name.match(/^system:serviceaccount:([^:]+):(.+)$/)
    return sa ? `${sa[2]}@${sa[1]}` : name
  })

  const open = computed(() => hello.value?.auth.open === true)

  return { status, user, expires, hello, lastError, displayName, open, resume, login, loginAsServer, logout, expired }
})
