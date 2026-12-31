import { afterEach, expect, it } from 'vitest'
import { startApp } from '@/test/app'
import { stoppedVm, vm } from '@/test/fixtures/objects'
import { calls, setScenario, theCluster } from '@/test/gateway'
import { k8s, refFor, vmApi } from './k8s'

const machines = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: 'lab' }
const web = { ...machines, name: 'web-1' }

afterEach(() => setScenario())

it('reads and changes objects', async () => {
  await startApp({ objects: () => [vm('web-1', {}, 'lab')], gateway: { 'resource.subresource': () => 'ok', 'resource.logs': () => 'a line' } })
  expect((await k8s.list(machines, { limit: 10 })).items.map((o) => o.metadata.name)).toEqual(['web-1'])
  const found = await k8s.get(web)
  expect(found.metadata.namespace).toBe('lab')
  await k8s.create(machines, stoppedVm('web-2', {}, 'lab'), { dryRun: true })
  expect(theCluster().list(machines)).toHaveLength(1)
  await k8s.create(machines, stoppedVm('web-2', {}, 'lab'))
  await k8s.replace(web, { ...found, spec: { ...found.spec, runStrategy: 'Halted' } })
  await k8s.patch(web, { metadata: { labels: { tier: 'front' } } })
  expect(calls('resource.patch')).toEqual([{ ...web, patch: { metadata: { labels: { tier: 'front' } } }, patchType: 'merge' }])
  expect(await k8s.get(web)).toMatchObject({ metadata: { labels: { tier: 'front' } }, spec: { runStrategy: 'Halted' } })
  await k8s.delete(web, { propagationPolicy: 'Foreground' })
  expect(theCluster().list(machines).map((o) => o.metadata.name)).toEqual(['web-2'])
  expect(calls('resource.delete')).toEqual([{ ...web, propagationPolicy: 'Foreground' }])
  await k8s.subresource({ ...web, subresource: 'evict' }, 'POST', { reason: 'x' }, { force: 'true' })
  await k8s.subresource({ ...web, subresource: 'status' })
  expect(calls('resource.subresource')).toEqual([{ ...web, subresource: 'evict', method: 'POST', body: { reason: 'x' }, query: { force: 'true' } }, { ...web, subresource: 'status', method: 'GET' }])
  expect(await k8s.logs('lab', 'pod-1', { tailLines: 5 })).toBe('a line')
  expect(calls('resource.logs')).toEqual([{ namespace: 'lab', name: 'pod-1', tailLines: 5 }])
})

it('sends no more than it was told', async () => {
  await startApp({ objects: () => [vm('web-1', {}, 'lab')], gateway: { 'resource.logs': () => '' } })
  await k8s.list(machines)
  await k8s.delete(web)
  await k8s.logs('lab', 'pod-1')
  await vmApi.action('start', 'lab', 'web-2')
  await vmApi.create({ metadata: { name: 'web-3' } })
  expect(['resource.list', 'resource.delete', 'resource.logs', 'vm.start', 'vm.create'].map((name) => calls(name))).toEqual([[machines], [web], [{ namespace: 'lab', name: 'pod-1' }], [{ namespace: 'lab', name: 'web-2' }], [{ vm: { metadata: { name: 'web-3' } } }]])
})

it('asks for what a machine can do, by the names the server knows', async () => {
  const names = ['vm.guest', 'vm.screenshot', 'console.ticket']
  await startApp({ objects: () => [], gateway: Object.fromEntries(names.map((name) => [name, () => ({})])) })
  await vmApi.action('stop', 'lab', 'web-1', { force: true })
  await vmApi.migrate('lab', 'web-1', 'heron')
  await vmApi.delete('lab', 'web-1', true)
  await vmApi.snapshot('lab', 'web-1', 'before', 'Before the update')
  await vmApi.restore('lab', 'web-1', 'before')
  await vmApi.clone('lab', 'web-1', 'web-2')
  await vmApi.guest('lab', 'web-1')
  await vmApi.screenshot('lab', 'web-1')
  await vmApi.consoleTicket('lab', 'web-1', 'serial')
  await vmApi.create({ metadata: { name: 'web-3' } }, { start: true })
  const on = { namespace: 'lab', name: 'web-1' }
  expect(['vm.stop', 'vm.migrate', 'vm.delete', 'vm.snapshot', 'vm.restore', 'vm.clone', ...names, 'vm.create'].map((name) => calls(name))).toEqual([
    [{ ...on, force: true }],
    [{ ...on, targetNode: 'heron' }],
    [{ ...on, deleteDisks: true }],
    [{ ...on, snapshot: 'before', description: 'Before the update' }],
    [{ ...on, snapshot: 'before' }],
    [{ ...on, target: 'web-2' }],
    [on],
    [on],
    [{ ...on, kind: 'serial' }],
    [{ vm: { metadata: { name: 'web-3' } }, start: true }],
  ])
})

it('knows where an object of a common kind lives', () => {
  expect(refFor(vm('web-1', {}, 'lab'))).toEqual(web)
  expect(refFor({ metadata: { name: 'x', uid: '1' } })).toBeNull()
  expect(refFor({ kind: 'VirtualMachine', metadata: { name: 'x', uid: '1' } })).toBeNull()
  expect(refFor({ apiVersion: 'example.com/v1', kind: 'Teapot', metadata: { name: 'x', uid: '1' } })).toBeNull()
})
