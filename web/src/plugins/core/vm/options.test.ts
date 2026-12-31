import { beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDialog, dialogState, toastState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { calls, theCluster } from '@/test/gateway'
import { NAMESPACE, vm } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import type { KObject } from '@/api/types'
import { optionRows } from './options'
import { SOFT_ANNOTATION, STRICT_ANNOTATION } from './placement'

const APP = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'app' }

/** A VM whose template has `spec`, and the options screen of it. */
async function screen(spec: object = {}, extra: object = {}) {
  const objects = () => [vm('app', { ...extra, spec: { template: { spec } } })]
  await startApp({ objects })
  const ctx = contextOf({ kind: 'vm', name: 'app', namespace: NAMESPACE }, theCluster().objects)
  const row = (id: string) => optionRows(ctx).find((r) => r.id === id)!
  /** A row's dialog, as the row opened it. */
  async function open(id: string) {
    dialogState.stack.splice(0)
    Object.assign(ctx, contextOf({ kind: 'vm', name: 'app', namespace: NAMESPACE }, theCluster().objects))
    void row(id).edit(ctx)
    await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
    return dialogState.stack[0].props as any
  }
  return {
    ctx,
    row,
    open,
    /** Save `values` over what a row's dialog shows. */
    async edit(id: string, values: object) {
      const { current, submit } = await open(id)
      await submit({ ...current(), ...values })
    },
    spec: () => (theCluster().get(APP) as KObject).spec.template.spec,
    problem: async (id: string, key: string, value: unknown) => (await open(id)).fields.find((f: any) => f.key === key).validate(value),
  }
}

beforeEach(() => startApp())

const required = { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'zone', operator: 'In', values: ['a'] }] }] } }

it('replaces affinity and tolerations in one step, so a refusal loses nothing', async () => {
  const { open, spec } = await screen({ affinity: { nodeAffinity: required, podAffinity: { x: 1 } }, tolerations: [{ key: 'old' }] })
  await (await open('affinity')).submit({ podAntiAffinity: { y: 2 } })
  await (await open('tolerations')).submit([{ key: 'new' }])
  expect(calls('resource.patch')).toHaveLength(2)
  expect(spec()).toMatchObject({ affinity: { podAntiAffinity: { y: 2 } }, tolerations: [{ key: 'new' }] })
  expect(spec().affinity).toEqual({ podAntiAffinity: { y: 2 } })
  await (await open('affinity')).submit(null)
  expect(spec()).not.toHaveProperty('affinity')
})

it('takes only a mapping for affinity and only a list for tolerations', async () => {
  const { open } = await screen()
  const affinity = (await open('affinity')).check
  const tolerations = (await open('tolerations')).check
  expect([affinity({ podAffinity: {} }), affinity([]), affinity('text')]).toEqual([null, expect.stringMatching(/^Write a mapping/), expect.stringMatching(/^Write a mapping/)])
  expect([tolerations([]), tolerations({ key: 'a' })]).toEqual([null, expect.stringMatching(/^Write a list/)])
})

it('refuses a grace period or a host name the cluster would', async () => {
  const { problem, edit, spec } = await screen()
  expect([await problem('grace', 'seconds', ''), await problem('grace', 'seconds', 0), await problem('grace', 'seconds', 1.5)]).toEqual([null, null, 'Use a whole number, 0 or more'])
  for (const key of ['hostname', 'subdomain']) {
    expect([await problem('hostname', key, ''), await problem('hostname', key, ' web ')]).toEqual([null, null])
    for (const bad of ['Web_1', 'w'.repeat(64)]) expect(await problem('hostname', key, bad)).toMatch(/^Lowercase letters/)
  }
  await edit('hostname', { hostname: ' web ' })
  expect(spec()).toMatchObject({ hostname: 'web' })
})

it('does not call an empty affinity a rule', async () => {
  const value = async (affinity: object) => (await screen({ affinity })).row('affinity').value
  expect([await value({ nodeAffinity: {} }), await value({ nodeAffinity: required, podAffinity: null })]).toEqual(['none', 'nodeAffinity'])
})

it('shows each option, set or not', async () => {
  const shown = async (spec: object, extra: object = {}) => {
    const { ctx } = await screen(spec, extra)
    return Object.fromEntries(optionRows(ctx).map((r) => [r.id, r.value]))
  }
  expect(await shown({ evictionStrategy: null, terminationGracePeriodSeconds: null, domain: { devices: { disks: [], interfaces: [] } }, volumes: [] }, { spec: {} })).toMatchObject({
    name: `${NAMESPACE}/app`, notes: 'none', tags: 'none', eviction: 'cluster default', boot: 'firmware default', grace: 'default (180s)', placement: 'any node', affinity: 'none', tolerations: 'none', hostname: 'app', resources: 'derived from the guest size', start: 'no', priority: 'none',
  })
  const notes = (text: string) => ({ metadata: { annotations: { 'kubevirt-webgui/notes': text }, labels: { 'tags.kubevirt-webgui/web': '' } } })
  const full = {
    evictionStrategy: 'None', terminationGracePeriodSeconds: 0, hostname: 'shop', subdomain: 'web', startStrategy: 'Paused', priorityClassName: 'high', tolerations: [{}],
    domain: { resources: { requests: { cpu: '1', memory: '2Gi' }, limits: { cpu: '2', memory: '4Gi' } }, devices: { disks: [{ name: 'root', bootOrder: 2, disk: {} }, { name: 'data', disk: {} }], interfaces: [{ name: 'lan', bootOrder: 1 }] } },
  }
  expect(await shown(full, notes('First\nSecond'))).toMatchObject({
    notes: 'First …', tags: 'web', eviction: 'None', boot: 'lan (network), root', grace: '0s', hostname: 'shop.web', start: 'yes', priority: 'high', tolerations: '1 rule', resources: 'cpu request 1, cpu limit 2, memory request 2Gi, memory limit 4Gi',
  })
  expect(await shown({ tolerations: [{}, {}] }, notes('One line'))).toMatchObject({ notes: 'One line', tolerations: '2 rules' })
  expect(optionRows({ kind: 'vm', name: 'app', namespace: NAMESPACE, object: null, related: {}, synced: true } as never).find((r) => r.id === 'hostname')!.value).toBe('app')
})

it('says where the VM may run', async () => {
  const value = async (spec: object, extra: object = {}) => (await screen(spec, extra)).row('placement').value
  const only = (...values: string[]) => ({ affinity: { nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'kubernetes.io/hostname', operator: 'In', values }] }] } } } })
  const host = { nodeSelector: { 'kubernetes.io/hostname': 'heron' } }
  expect(await value(host)).toBe('pinned to heron')
  expect(await value({ nodeSelector: { zone: 'a', rack: '1' } })).toBe('zone=a, rack=1')
  expect(await value({ nodeSelector: { zone: 'a' } })).toBe('zone=a')
  expect(await value(only('heron', 'kestrel'))).toBe('only heron, kestrel (set by affinity)')
  expect(await value(only())).toBe('only no node (set by affinity)')
  expect(await value({ nodeSelector: { zone: 'a' }, ...only('heron') })).toBe('zone=a (affinity: only heron)')
  expect(await value({ nodeSelector: { zone: 'a' }, ...only() })).toBe('zone=a (affinity: only no node)')
  expect(await value({}, { metadata: { annotations: { [SOFT_ANNOTATION]: 'true', [STRICT_ANNOTATION]: JSON.stringify({ nodeSelector: host.nodeSelector, nodeAffinity: null }) } } })).toBe('pinned to heron (preferred; any allowed node when it cannot)')
})

/** What each dialog saves when it is filled in, and when it is emptied again. */
describe('saving', () => {
  it('starts from nothing when nothing is set, or the VM is gone', async () => {
    const { ctx, open } = await screen({ evictionStrategy: null, terminationGracePeriodSeconds: null })
    expect([(await open('eviction')).current(), (await open('grace')).current()]).toEqual([{ strategy: '' }, { seconds: '' }])
    ctx.object = null
    expect((dialogState.stack[0].props as any).current()).toEqual({ seconds: '' })
  })

  it.each([
    ['eviction', { strategy: 'LiveMigrate' }, { evictionStrategy: 'LiveMigrate' }, { strategy: '' }, 'evictionStrategy'],
    ['grace', { seconds: 30 }, { terminationGracePeriodSeconds: 30 }, { seconds: '' }, 'terminationGracePeriodSeconds'],
    ['hostname', { hostname: ' shop ', subdomain: ' web ' }, { hostname: 'shop', subdomain: 'web' }, { hostname: '', subdomain: '' }, 'subdomain'],
    ['start', { paused: true }, { startStrategy: 'Paused' }, { paused: false }, 'startStrategy'],
    ['priority', { name: ' high ' }, { priorityClassName: 'high' }, { name: '' }, 'priorityClassName'],
  ])('%s', async (id, values, expected, emptied, key) => {
    const { edit, open, spec } = await screen()
    await edit(id, values)
    expect(spec()).toMatchObject(expected)
    expect((await open(id)).current()).toEqual(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])))
    await edit(id, emptied)
    expect(spec()).not.toHaveProperty(key)
  })

  it('requests and limits', async () => {
    const { edit, open, spec, problem } = await screen({ domain: { resources: null } })
    const none = { cpuRequest: '', cpuLimit: '', memoryRequest: '', memoryLimit: '' }
    expect((await open('resources')).current()).toEqual(none)
    for (const [key, good, bad] of [['cpuRequest', '500m', '1Gi'], ['cpuLimit', '2', 'x'], ['memoryRequest', '1Gi', '1'], ['memoryLimit', '2Gi', 'x']]) expect([await problem('resources', key, ''), await problem('resources', key, good), await problem('resources', key, bad)]).toEqual([null, null, expect.any(String)])
    const all = { cpuRequest: '500m', cpuLimit: '2', memoryRequest: '1Gi', memoryLimit: '2Gi' }
    await edit('resources', all)
    expect(spec().domain.resources).toEqual({ requests: { cpu: '500m', memory: '1Gi' }, limits: { cpu: '2', memory: '2Gi' } })
    expect((await open('resources')).current()).toEqual(all)
    await edit('resources', none)
    expect(spec().domain.resources).toEqual({ requests: {}, limits: {} })
  })

  it('notes and the run strategy', async () => {
    const { edit, open } = await screen({}, { metadata: { annotations: null }, spec: { running: true, runStrategy: null } })
    expect([(await open('notes')).current(), (await open('run')).current()]).toEqual([{ notes: '' }, { strategy: 'Always' }])
    await edit('notes', { notes: ' Kept as typed ' })
    await edit('run', { strategy: 'Manual' })
    const saved = theCluster().get(APP) as KObject
    expect(saved.metadata.annotations).toEqual({ 'kubevirt-webgui/notes': ' Kept as typed ' })
    expect(saved.spec).toMatchObject({ runStrategy: 'Manual' })
    expect(saved.spec).not.toHaveProperty('running')
    await edit('notes', { notes: ' \n' })
    expect((theCluster().get(APP) as KObject).metadata.annotations).toEqual({})
    theCluster().change(APP, { spec: { runStrategy: null } })
    expect((await open('run')).current()).toEqual({ strategy: 'Halted' })
  })

  it('affinity written by hand ends a soft placement', async () => {
    const { open } = await screen({}, { metadata: { annotations: { [SOFT_ANNOTATION]: 'true', [STRICT_ANNOTATION]: '{}' } } })
    const dialog = await open('affinity')
    expect(dialog.current()).toBeUndefined()
    await dialog.submit({ podAffinity: { x: 1 } })
    expect((theCluster().get(APP) as KObject).metadata.annotations).toEqual({})
  })
})

it('says that it was saved, and nothing when it was cancelled', async () => {
  const { ctx } = await screen()
  for (const { id, edit } of optionRows(ctx).slice(1)) {
    for (const [result, toasts] of [[undefined, 0], [{}, 1]] as const) {
      dialogState.stack.splice(0)
      toastState.toasts.splice(0)
      const done = edit(ctx)
      await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
      closeDialog(dialogState.stack[0].id, result)
      await done
      expect(toastState.toasts, id).toHaveLength(toasts)
    }
  }
  toastState.toasts.splice(0)
  optionRows(ctx)[0].edit(ctx)
  expect(toastState.toasts[0].message).toMatch(/names cannot be changed/)
})
