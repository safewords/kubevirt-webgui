import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway } from '@/api/gateway'
import { startApp } from '@/test/app'
import { useSession } from '@/stores/session'
import { createAppRouter } from './router'

vi.mock('@/views/LoginView.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/MainView.vue', () => ({ default: { render: () => null } }))
vi.mock('@/views/ConsoleView.vue', () => ({ default: { render: () => null } }))

async function visit(path: string) {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  return router
}
const at = async (path: string) => (await visit(path)).currentRoute.value.fullPath

beforeEach(() => (document.body.innerHTML = ''))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('signed in', () => {
  beforeEach(() => startApp())

  it.each([
    ['/', '/dc'],
    ['/dc/events', '/dc/events'],
    ['/c/node/heron', '/c/node/heron'],
    ['/n/vm/lab/web-1/hardware', '/n/vm/lab/web-1/hardware'],
    ['/console/lab/web-1?kind=serial', '/console/lab/web-1?kind=serial'],
    ['/nowhere/at/all', '/dc'],
    // Signed in already: on to where the link meant to go, inside this app.
    ['/login', '/dc'],
    ['/login?next=/n/vm/lab/web-1?tab=1', '/n/vm/lab/web-1?tab=1'],
    ['/login?next=//evil.example/x', '/dc'],
  ])('%s leads to %s', async (path, to) => expect(await at(path)).toBe(to))
})

describe('not signed in', () => {
  beforeEach(() => startApp({ session: 'anonymous' }))

  it.each([
    ['/', '/login'],
    ['/dc', '/login'],
    ['/n/vm/lab/web-1?tab=1', '/login?next=/n/vm/lab/web-1?tab=1'],
    ['/console/lab/web-1', '/login?next=/console/lab/web-1'],
    ['/login?next=/c/node/heron', '/login?next=/c/node/heron'],
  ])('%s asks to sign in', async (path, to) => expect(await at(path)).toBe(to))
})

it('waits a few seconds for the server, not longer', async () => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  vi.spyOn(gateway, 'connect').mockImplementation(() => {})
  vi.spyOn(gateway, 'whenHello').mockReturnValue(new Promise(() => {}))
  const visiting = at('/c/node/heron')
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1000)
  expect(await visiting).toBe('/login?next=/c/node/heron')
  expect(useSession().status).toBe('starting')
  expect(gateway.connect).toHaveBeenCalled()
})

describe('a new page', () => {
  it('gives its heading the focus, but not the first one or for a change of query', async () => {
    await startApp()
    document.body.innerHTML = '<button>Before</button><main><h1>Datacenter</h1></main>'
    const [button, heading] = [document.querySelector('button')!, document.querySelector('h1')!]
    button.focus()
    const router = await visit('/dc')
    await vi.dynamicImportSettled()
    expect(document.activeElement).toBe(button)
    await router.push('/dc?tab=1')
    await Promise.resolve()
    expect(document.activeElement).toBe(button)
    await router.push('/c/node/heron')
    await vi.waitFor(() => expect(document.activeElement).toBe(heading))
    heading.remove()
    await expect(router.push('/dc/events')).resolves.toBeUndefined()
  })
})
