import { faCubes } from '@fortawesome/free-solid-svg-icons'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { byOrder, definePlugin, install, registry, syncPlugins, type Plugin, type PluginApi } from './registry'

const Component = { render: () => null }
const icon = faCubes
let served: string[]
const has = (spec: string) => served.includes(spec)
const sync = () => syncPlugins(has)
const plugin = (id: string, setup: (api: PluginApi) => void, extra: Partial<Plugin> = {}) => definePlugin({ id, name: id, setup, ...extra })
const status = () => registry.plugins.map((p) => [p.id, p.active, p.error])

/** One of everything, titled by who made it. */
const everything = (title: string) => (api: PluginApi) => {
  api.kind({ id: 'vm', title, icon, scope: 'namespaced', status: Component })
  api.panel({ id: 'summary', kind: 'vm', title, icon, component: Component })
  api.action({ id: 'start', kind: 'vm', title, icon, run: () => {} })
  api.treeView({ id: 'server', title, build: () => [] })
  api.createItem({ id: 'vm', title, icon, run: () => {} })
  api.settings({ id: 'general', title, icon, component: Component })
}
const titles = () => [registry.kinds.vm?.title, ...[registry.panels, registry.actions, registry.treeViews, registry.createItems, registry.settings].map((list) => list.map((d) => d.title).join())]
const all = (title: string) => Array(6).fill(title)

beforeEach(() => {
  served = ['backup.kubevirt.io']
  Object.assign(registry, { plugins: [], kinds: {}, panels: [], actions: [], treeViews: [], createItems: [], settings: [] })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('puts what a plugin brings on screen, once', () => {
  const setup = vi.fn(everything('Core'))
  install(plugin('core', setup), 'builtin', has)
  install(plugin('core', setup), 'external', has)
  expect(setup).toHaveBeenCalledOnce()
  expect(titles()).toEqual(all('Core'))
  expect(status()).toEqual([['core', true, undefined]])
})

it('takes the later word of one plugin about the same thing', () => {
  install(plugin('core', (api) => (everything('First')(api), everything('Second')(api))), 'builtin', has)
  expect(titles()).toEqual(all('Second'))
})

describe('a plugin that needs something of the cluster', () => {
  const backups = (extra: Partial<Plugin> = {}) => plugin('backups', everything('Backups'), { requires: ['backup.kubevirt.io'], ...extra })

  it('comes and goes with it', () => {
    served = []
    const teardown = vi.fn()
    install(backups({ teardown }), 'external', has)
    sync()
    expect(status()).toEqual([['backups', false, 'cluster lacks backup.kubevirt.io']])
    served = ['backup.kubevirt.io']
    sync()
    sync()
    expect([titles(), status()]).toEqual([all('Backups'), [['backups', true, undefined]]])
    served = []
    sync()
    expect(teardown).toHaveBeenCalledOnce()
    expect(titles()).toEqual([undefined, '', '', '', '', ''])
    expect(status()).toEqual([['backups', false, 'cluster lacks backup.kubevirt.io']])
  })

  it('gives back the built-in screens it had replaced', () => {
    install(plugin('core', everything('Core')), 'builtin', has)
    install(backups(), 'external', has)
    install(plugin('theirs', everything('Theirs'), { requires: ['theirs'] }), 'external', has)
    expect(titles()).toEqual(all('Backups'))
    served.push('theirs')
    sync()
    expect(titles()).toEqual(all('Theirs'))
    // One in the middle goes: nothing changes on screen, and it does not come back.
    served = ['theirs']
    sync()
    expect(titles()).toEqual(all('Theirs'))
    served = []
    sync()
    expect(titles()).toEqual(all('Core'))
  })

  it('is gone even when it cannot clean up after itself', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    install(backups({ teardown: () => { throw new Error('stuck') } }), 'external', has)
    served = []
    sync()
    expect(error).toHaveBeenCalledOnce()
    expect(titles()[0]).toBeUndefined()
  })
})

it('leaves nothing of a plugin that fails half-way, and does not try it again', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  install(plugin('core', everything('Core')), 'builtin', has)
  const setup = vi.fn((api: PluginApi) => {
    everything('Broken')(api)
    throw new Error('broken')
  })
  install(plugin('broken', setup), 'external', has)
  install(plugin('odd', () => { throw 'a string' }, { requires: ['backup.kubevirt.io'] }), 'external', has)
  sync()
  expect(titles()).toEqual(all('Core'))
  expect(status()).toEqual([['core', true, undefined], ['broken', false, 'broken'], ['odd', false, 'a string']])
  expect(setup).toHaveBeenCalledOnce()
})

it('does not say that a plugin works when it failed on coming alive', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  served = []
  install(plugin('late', () => { throw new Error('broken') }, { requires: ['x'] }), 'external', has)
  served = ['x']
  sync()
  expect(console.info).not.toHaveBeenCalled()
  expect(status()).toEqual([['late', false, 'broken']])
})

it('puts what has no order last', () => {
  expect([{ title: 'c' }, { title: 'b', order: 20 }, { title: 'a', order: 10 }].sort(byOrder).map((d) => d.title)).toEqual(['a', 'b', 'c'])
  expect(byOrder({}, { order: 100 })).toBe(0)
})
