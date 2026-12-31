import { expect, it } from 'vitest'
import { reactive } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import { startApp } from '@/test/app'
import { calls, fail, theCluster, type Answer } from '@/test/gateway'
import { NAMESPACE, vm } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import { held, replacing, updateTemplate, updateVm } from './update'

const APP = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'app' }
const context = () => contextOf({ kind: 'vm', name: 'app', namespace: NAMESPACE }, theCluster().objects)
const version = (resourceVersion: string) => vm('app', { metadata: { resourceVersion } })
const conflict = fail(409, 'Conflict', 'the object has been modified')

/** A VM at version 1, which others have made version 2 since. */
const start = (patch?: Answer) => startApp({ objects: () => [version('1')], gateway: { 'resource.get': () => version('2'), ...(patch ? { 'resource.patch': patch } : {}) } })

it('builds the change again on the newer VM after a conflict', async () => {
  await start(((request: any) => (calls('resource.patch').length === 1 ? (conflict as any)(request) : {})) as Answer)
  const seen: string[] = []
  await updateVm(context(), (object) => (seen.push(object.metadata.resourceVersion!), { spec: {} }))
  expect(seen).toEqual(['1', '2'])
  expect(calls('resource.patch').map((c) => c.patch.metadata.resourceVersion)).toEqual(['1', '2'])
})

it('gives up after three conflicts, and at once on anything else', async () => {
  await start(conflict)
  await expect(updateVm(context(), () => ({}))).rejects.toMatchObject({ status: 409 })
  expect(calls('resource.patch')).toHaveLength(3)
  await start(fail(422, 'Invalid', 'no'))
  await expect(updateVm(context(), () => ({}))).rejects.toMatchObject({ status: 422 })
  expect(calls('resource.patch')).toHaveLength(1)
})

it('reads a VM the screen does not have, and one without a template', async () => {
  await start(() => ({}))
  await updateTemplate({ ...context(), object: null } as ObjectContext, () => ({ hostname: 'web' }))
  expect(calls('resource.patch')[0].patch).toMatchObject({ metadata: { resourceVersion: '2' }, spec: { template: { spec: { hostname: 'web' } } } })
  await updateTemplate({ ...context(), object: { ...version('1'), spec: {} } } as ObjectContext, (spec) => (expect(spec).toEqual({}), {}))
})

it('keeps to the VM it was taken for, and follows its changes', async () => {
  await startApp({ objects: () => [vm('app'), vm('other')] })
  const screen = reactive({ ...context(), synced: true }) as ObjectContext
  const mine = held(screen)
  Object.assign(screen, { object: version('5') })
  expect(mine.object!.metadata.resourceVersion).toBe('5')
  Object.assign(screen, contextOf({ kind: 'vm', name: 'other', namespace: NAMESPACE }, theCluster().objects), { synced: false })
  expect([mine.name, mine.object!.metadata.name, mine.synced]).toEqual(['app', 'app', false])
  expect(mine.related).not.toBe(screen.related)
  expect(theCluster().get(APP).metadata.name).toBe('app')
})

it('writes what is gone as null, at every depth, and lists whole', () => {
  expect(replacing({ a: 1, b: { c: 1, d: [1] } }, { b: { d: [2] }, e: 3 })).toEqual({ a: null, b: { c: null, d: [2] }, e: 3 })
  expect([replacing({ a: 1 }, null), replacing(undefined, { a: 1 }), replacing([1], { a: 1 })]).toEqual([null, { a: 1 }, { a: 1 }])
})
