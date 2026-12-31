import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useUi } from './ui'

let pinia: Pinia
let media: Record<string, { matches: boolean; listeners: Set<() => void> }>
const DARK = '(prefers-color-scheme: dark)'
const PHONE = '(max-width: 767px)'
const isDark = () => document.documentElement.classList.contains('dark')
const saved = () => JSON.parse(localStorage.getItem('kve.ui') ?? 'null')

beforeEach(() => {
  localStorage.clear()
  media = { [DARK]: { matches: false, listeners: new Set() }, [PHONE]: { matches: false, listeners: new Set() } }
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return media[query].matches
    },
    addEventListener: (_: string, listener: () => void) => media[query].listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => media[query].listeners.delete(listener),
  }))
  pinia = createPinia()
  setActivePinia(pinia)
})
afterEach(() => {
  disposePinia(pinia)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('is dark until told otherwise, and can follow the system', async () => {
  const ui = useUi()
  expect(isDark()).toBe(true)
  ui.theme = 'light'
  await nextTick()
  expect([isDark(), saved().theme]).toEqual([false, 'light'])
  ui.theme = 'system'
  await nextTick()
  expect(isDark()).toBe(false)
  media[DARK].matches = true
  media[DARK].listeners.forEach((listener) => listener())
  expect(isDark()).toBe(true)
})

it('stops following the system when it is gone', () => {
  useUi()
  expect(media[DARK].listeners.size).toBe(1)
  disposePinia(pinia)
  expect(media[DARK].listeners.size).toBe(0)
})

it('comes back as it was left', () => {
  localStorage.setItem('kve.ui', JSON.stringify({ treeView: 'type', treeWidth: 320, expanded: ['vm:lab/web-1'] }))
  const ui = useUi()
  expect([ui.treeView, ui.treeWidth, ui.taskPanelHeight, ui.isOpen('vm:lab/web-1', 2)]).toEqual(['type', 320, 200, true])
})

it('starts with its defaults when what was saved cannot be read, and works when nothing can be saved', async () => {
  localStorage.setItem('kve.ui', '{')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  const ui = useUi()
  expect(ui.treeView).toBe('server')
  ui.treeView = 'type'
  await nextTick()
  expect(ui.treeView).toBe('type')
})

it('opens the tree two levels deep, and remembers what was changed', async () => {
  const ui = useUi()
  expect([0, 1, 2].map((depth) => ui.isOpen('x', depth))).toEqual([true, true, false])
  ui.toggle('x', 1)
  ui.toggle('y', 2)
  expect([ui.isOpen('x', 1), ui.isOpen('y', 2)]).toEqual([false, true])
  await nextTick()
  expect([saved().collapsed, saved().expanded]).toEqual([['x'], ['y']])
  ui.toggle('x', 1)
  ui.toggle('y', 2)
  ui.toggle('x', 1, true)
  expect([ui.isOpen('x', 1), ui.isOpen('y', 2)]).toEqual([true, false])
})

it('starts with the tasks folded away on a phone, unless they were opened before', () => {
  media[PHONE].matches = true
  expect(useUi().taskPanelOpen).toBe(false)
  disposePinia(pinia)
  localStorage.setItem('kve.ui', JSON.stringify({ taskPanelOpen: true }))
  setActivePinia((pinia = createPinia()))
  expect(useUi().taskPanelOpen).toBe(true)
})
