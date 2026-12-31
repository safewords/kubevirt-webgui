import { afterEach, expect, it, vi } from 'vitest'
import { config } from '@fortawesome/fontawesome-svg-core'
import { gateway } from '@/api/gateway'
import { registry } from '@/plugins/registry'
import { ask, confirm, openTaskLog } from '@/services/dialogs'
import { page } from '@/services/page'
import { usualObjects } from '@/test/fixtures/objects'
import { calls, gatewaySettled, greetWith, setScenario, startTask } from '@/test/gateway'

afterEach(() => vi.restoreAllMocks())

// All of the app is loaded in here, which takes a while on a busy machine.
it('starts the app: signed in, with its plugins and dialogs, on the page of the address', async () => {
  const go = vi.spyOn(page, 'go').mockImplementation(() => {})
  document.body.innerHTML = '<div id="app"></div>'
  // jsdom lays nothing out.
  Element.prototype.scrollIntoView = () => {}
  history.replaceState(null, '', '/c/node/heron/events')
  localStorage.setItem('kve.ticket', JSON.stringify({ ticket: 'stored', expires: Math.floor(Date.now() / 1000) + 3600 * 8 }))
  setScenario({ objects: usualObjects() })
  greetWith({})
  await import('./main')
  const { router } = await import('./router')
  await router.isReady()
  await gatewaySettled()

  expect(document.getElementById('app')?.dataset.mounted).toBe('true')
  expect(config.autoAddCss).toBe(false)
  expect(calls('auth.resume')).toEqual([{ ticket: 'stored' }])
  expect(registry.plugins.filter((p) => p.active).map((p) => p.id)).toEqual(['core', 'atomic-usb'])
  expect(window.KubeVirtGui.registry).toBe(registry)
  await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toContain('heron'))

  const text = () => document.body.textContent
  void confirm({ title: 'Stop web-1?', message: 'It is switched off.' })
  void ask({ title: 'Name the snapshot', label: 'Name', confirmText: 'Save' })
  const { task } = startTask('vm.start', { kind: 'vm', namespace: 'lab', name: 'web-1' })
  openTaskLog(task)
  await vi.waitFor(() => ['Stop web-1?', 'Name the snapshot', 'Task viewer'].forEach((title) => expect(text()).toContain(title)))

  gateway.onSessionExpired!()
  expect(go).toHaveBeenCalledWith('/login?expired=1&next=%2Fc%2Fnode%2Fheron%2Fevents')
}, 180_000)
