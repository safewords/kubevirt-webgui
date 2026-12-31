import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gateway, type Hello } from '@/api/gateway'
import { currentPinia, startApp } from '@/test/app'
import { discovery, discoveryWithout } from '@/test/fixtures/discovery'
import { calls } from '@/test/gateway'

const module = (text: string) => `data:text/javascript,${encodeURIComponent(text)}`
const good = module("export default { id: 'backups', name: 'Backups', setup(api) { api.createItem({ id: 'backup', title: 'Back up', run() {} }) } }")
const named = module("export const plugin = { id: 'named', name: 'Named', setup() {} }")

async function load(pluginUrls: string[] | undefined, options: Parameters<typeof startApp>[0] = {}) {
  await startApp({ cold: true, ...options })
  gateway.hello.value = { ...gateway.hello.value!, pluginUrls } as Hello
  // The loader installs once in the life of a page.
  vi.resetModules()
  vi.doMock('@/api/gateway', () => ({ gateway, errorMessage: String }))
  const [{ loadPlugins, exposeApi }, { registry }, { useCluster }] = await Promise.all([import('./loader'), import('./registry'), import('@/stores/cluster')])
  const { setActivePinia } = await import('pinia')
  setActivePinia(currentPinia())
  exposeApi()
  await loadPlugins()
  await loadPlugins()
  return { registry, cluster: useCluster() }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('installs the built-in plugins, then the ones the server lists', async () => {
  const { registry } = await load([good, named])
  expect(registry.plugins.map((p) => [p.id, p.source, p.active])).toEqual([
    ['core', 'builtin', true],
    ['atomic-usb', 'builtin', true],
    ['backups', 'external', true],
    ['named', 'external', true],
  ])
  expect(registry.createItems.map((c) => c.id)).toContain('backup')
  expect(calls('cluster.discovery')).toHaveLength(1)
})

it('does not read the cluster again when that is done', async () => {
  const { registry } = await load([], { cold: false })
  expect(registry.plugins.map((p) => p.active)).toEqual([true, true])
  expect(calls('cluster.discovery')).toEqual([])
})

it('goes on past one that does not load, and keeps its name with the reason', async () => {
  const [empty, broken] = [module('export default {}'), module("throw new Error('no such thing')")]
  const { registry } = await load([empty, broken, module("throw 'just text'"), good])
  expect(registry.plugins.slice(2).map((p) => [p.name, p.active, p.error])).toEqual([
    [empty, false, 'the module does not export a plugin'],
    [broken, false, 'no such thing'],
    [module("throw 'just text'"), false, 'just text'],
    ['Backups', true, undefined],
  ])
  expect(registry.plugins[2].setup({} as never)).toBeUndefined()
})

it('follows what the cluster serves', async () => {
  let served = discoveryWithout('atomicusb.safewords.io')
  const { registry, cluster } = await load(undefined, { gateway: { 'cluster.discovery': () => served } })
  const usb = () => registry.plugins.find((p) => p.id === 'atomic-usb')!
  const before = usb().active
  served = discovery
  await cluster.load()
  await vi.waitFor(() => expect(usb().active).toBe(true))
  expect(before).toBe(false)
})

it('gives plugins what they need, without a copy of their own', async () => {
  await load([])
  const api = window.KubeVirtGui as any
  expect(Object.keys(api).sort()).toEqual(['Vue', 'can', 'definePlugin', 'dialogs', 'gateway', 'icon', 'k8s', 'registry', 'useCluster', 'useObject', 'useWatch', 'vmApi'])
  expect(api.icon('box', 512, 512, 'M0 0')).toEqual({ prefix: 'fas', iconName: 'box', icon: [512, 512, [], '', 'M0 0'] })
})
