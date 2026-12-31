import { beforeEach, expect, it, vi } from 'vitest'
import { dialogState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { calls, theCluster } from '@/test/gateway'
import { NAMESPACE, vm } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import type { KObject } from '@/api/types'
import { optionRows } from './options'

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
