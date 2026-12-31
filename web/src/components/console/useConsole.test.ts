import { createApp, defineComponent, reactive } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { startApp } from '@/test/app'
import { calls, fail, type Asked } from '@/test/gateway'
import { consoles, consoleTicket } from '@/test/fixtures/consoles'
import { mayTakeFocus, useConsole } from './useConsole'

const target = reactive({ namespace: 'virtual-machines', name: 'web-1' })
const attach = vi.fn()
const detach = vi.fn()

function open(options: { detach?: () => void } = { detach }) {
  let it!: ReturnType<typeof useConsole>
  const app = createApp(
    defineComponent({
      setup() {
        it = useConsole(target, { kind: 'vnc', attach, ...options })
        return () => null
      },
    }),
  )
  app.mount(document.createElement('div'))
  return Object.assign(it, { close: () => app.unmount() })
}
const opened = (count = 1) => vi.waitFor(() => expect(consoles()).toHaveLength(count))
const gone = (index = 0) => vi.waitFor(() => expect(consoles()[index].readyState).toBe(3))

/** Tickets that are handed out when the test says so. */
let tickets: Array<() => void> = []
const later = { 'console.ticket': ({ params }: Asked) => new Promise((resolve) => tickets.push(() => resolve({ path: `/ws/console/of-${params.name}` }))) }

beforeEach(async () => {
  target.name = 'web-1'
  tickets = []
  attach.mockReset()
  detach.mockReset()
  await startApp({ gateway: consoleTicket })
})

it('opens the socket its ticket names', async () => {
  const view = open()
  expect(view.status.value).toBe('connecting')
  await opened()
  expect(calls('console.ticket')).toEqual([{ namespace: 'virtual-machines', name: 'web-1', kind: 'vnc' }])
  expect(consoles()[0].url).toMatch(/\/ws\/console\/vnc-of-web-1$/)
  expect(attach).toHaveBeenCalledOnce()
  view.connected()
  expect(view.status.value).toBe('connected')
  view.close()
  await gone()
  expect(detach).toHaveBeenCalled()
})

it.each([
  [1000, 'console closed', 'disconnected', /^The console closed/],
  [1000, '', 'disconnected', /^The console closed/],
  [1000, 'virtualmachineinstance web-1 is not running', 'error', 'The console did not open: virtualmachineinstance web-1 is not running'],
  [1011, 'console closed', 'error', 'The connection to the console was lost.'],
])('says why it ended: %i %j', async (code, reason, status, message) => {
  const view = open({})
  await opened()
  consoles()[0].close(code, reason)
  await vi.waitFor(() => expect(view.status.value).toBe(status))
  expect(view.message.value).toMatch(message)
  view.close()
})

it('says why there is no ticket', async () => {
  await startApp({ gateway: { 'console.ticket': fail(403, 'Forbidden', 'you may not open consoles') } })
  const view = open()
  await vi.waitFor(() => expect(view.message.value).toBe('The console did not open: you may not open consoles'))
  expect(consoles()).toEqual([])
  view.close()
})

it('gives up on a console that cannot be used, and leaves no socket behind', async () => {
  const view = open()
  await opened()
  view.failed('The VM refused.')
  expect([view.status.value, view.message.value]).toEqual(['error', 'The VM refused.'])
  await gone()
  expect(view.message.value).toBe('The VM refused.')
  view.close()
})

it('opens nothing once the view is closed', async () => {
  await startApp({ gateway: later })
  const view = open()
  await vi.waitFor(() => expect(tickets).toHaveLength(1))
  view.close()
  tickets[0]()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(consoles()).toEqual([])
})

it('opens one socket for two impatient clicks', async () => {
  await startApp({ gateway: later })
  const view = open()
  void view.connect()
  void view.connect()
  await vi.waitFor(() => expect(tickets).toHaveLength(3))
  for (const give of tickets) give()
  await opened()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(consoles()).toHaveLength(1)
  view.close()
})

it('hears nothing more of a refusal it no longer waits for', async () => {
  let refuse!: () => void
  await startApp({ gateway: { 'console.ticket': () => new Promise((_, reject) => (refuse = () => reject({ status: 500, code: 'Late', message: 'late' }))) } })
  const view = open()
  await vi.waitFor(() => expect(refuse).toBeDefined())
  view.close()
  refuse()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(view.message.value).toBe('')
})

it('is not disturbed by the end of the connection before', async () => {
  const view = open()
  await opened()
  view.connected()
  void view.connect()
  await opened(2)
  view.connected()
  await gone(0)
  expect(view.status.value).toBe('connected')
  view.close()
})

it('goes to another machine shown in its place', async () => {
  const view = open()
  await opened()
  target.name = 'database'
  await opened(2)
  await gone(0)
  expect(consoles()[1].url).toMatch(/vnc-of-database$/)
  view.close()
})

it('takes the keyboard only from someone who is not typing', () => {
  document.body.innerHTML = '<button>Console</button><input><dialog open><button id="yes">Yes</button></dialog>'
  expect(mayTakeFocus()).toBe(true)
  document.querySelector('button')!.focus()
  expect(mayTakeFocus()).toBe(true)
  document.querySelector('input')!.focus()
  expect(mayTakeFocus()).toBe(false)
  document.getElementById('yes')!.focus()
  expect(mayTakeFocus()).toBe(false)
})
