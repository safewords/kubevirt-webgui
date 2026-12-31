import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KObject } from '@/api/types'
import { registry } from '@/plugins/registry'
import { closeDialog, dialogState, toastState } from '@/services/dialogs'
import { startApp, type AppOptions } from '@/test/app'
import { condition, usualObjects, vmi } from '@/test/fixtures/objects'
import { nodeGateway } from '@/test/fixtures/nodes'
import { calls, never, theCluster } from '@/test/gateway'
import { contextOf } from '@/test/story'
import { useInventory } from '@/plugins/core/inventory'
import { drainMessage } from './index'

const action = (id: string) => registry.actions.find((a) => a.kind === 'node' && a.id === id)!
const on = (name: string) => contextOf({ kind: 'node', name })
/** Answer the question on the screen; it returns what was asked. */
async function answer(result?: unknown) {
  await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
  const { id, props } = dialogState.stack[0]
  closeDialog(id, result)
  return props as { title: string; message: string; confirmText: string; options: Array<{ key: string; default: boolean; hint: string }> }
}
const start = async (app: AppOptions = {}) => {
  await startApp({ ...app, gateway: { ...nodeGateway, ...app.gateway } })
  useInventory()
}
const loaded = () => vi.waitFor(() => expect(useInventory().vmis.length).toBeGreaterThan(0))
const pinned = (name: string, ns?: string) => vmi(name, { status: { nodeName: 'kestrel', conditions: [condition('LiveMigratable', 'False', 'HostDevice')] } }, ns)

describe('cordoning', () => {
  beforeEach(() => start())

  it('offers one of the two, by whether the node takes new machines', () => {
    expect([action('cordon').visible!(on('heron')), action('uncordon').visible!(on('heron'))]).toEqual([true, false])
    expect([action('cordon').visible!(on('plover')), action('uncordon').visible!(on('plover'))]).toEqual([false, true])
    for (const id of ['cordon', 'uncordon', 'drain']) {
      expect(action(id).enabled!(on('heron'))).toBe(true)
      expect(action(id).enabled!(on('unseen'))).toBe(false)
      expect([action(id).access!(on('heron'))].flat()).toContainEqual({ verb: 'patch', group: '', resource: 'nodes', name: 'heron' })
    }
  })

  it('asks first, naming the node', async () => {
    void action('cordon').run(on('heron'))
    expect((await answer()).message).toMatch(/Mark heron unschedulable\?/)
    const done = action('cordon').run(on('heron'))
    await answer({ options: {} })
    await done
    expect(calls('node.cordon')).toEqual([{ name: 'heron' }])
    expect(theCluster().get({ apiVersion: 'v1', resource: 'nodes', name: 'heron' }).spec.unschedulable).toBe(true)
  })

  it('takes a node back without a question', async () => {
    await action('uncordon').run(on('plover'))
    expect(calls('node.uncordon')).toEqual([{ name: 'plover' }])
    expect(toastState.toasts[0]).toMatchObject({ title: 'Uncordon plover', message: 'Task started' })
  })
})

describe('draining', () => {
  it('evicts other pods only when asked to, and opens the log', async () => {
    await start()
    await loaded()
    void action('drain').run(on('heron'))
    const asked = await answer()
    expect(asked).toMatchObject({ title: 'Drain heron', confirmText: 'Drain', danger: true })
    expect(asked.options[0]).toMatchObject({ key: 'evictPods', default: false })
    expect(asked.options[0].hint).toMatch(/A VM that cannot migrate may be shut down/)
    expect(calls('node.drain')).toEqual([])
    void action('drain').run(on('heron'))
    await answer({ options: { evictPods: true } })
    await vi.waitFor(() => expect(calls('node.drain')).toEqual([{ name: 'heron', evictPods: true }]))
    // The task's log.
    await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
  })

  it('says who moves', async () => {
    await start()
    await loaded()
    expect(drainMessage('heron')).toMatch(/1 VM here, of which 1 can move\.$/)
    expect(drainMessage('plover')).toMatch(/No VMs run here\.$/)
  })

  it('names those that stay, with their namespace, and leaves out those that have finished', async () => {
    const done = vmi('done', { status: { nodeName: 'kestrel', phase: 'Succeeded', conditions: [] } })
    await start({ objects: () => [...usualObjects(), done, pinned('licence', 'lab')] })
    await loaded()
    expect(drainMessage('kestrel')).toMatch(/3 VMs here, of which 2 can move\.\n\nThis one cannot live-migrate, and stays until you deal with it: lab\/licence\.$/)
  })

  it('does not list hundreds', async () => {
    const many: KObject[] = Array.from({ length: 12 }, (_, i) => pinned(`pinned-${i + 10}`))
    await start({ objects: () => [...usualObjects(), ...many] })
    await loaded()
    expect(drainMessage('kestrel')).toMatch(/These cannot live-migrate, and stay until you deal with them: .*pinned-19 and 2 more\.$/)
  })

  it('does not say that nothing runs here before it has looked', async () => {
    await start({ gateway: { 'watch virtualmachineinstances': never } })
    expect(drainMessage('kestrel')).toMatch(/have not been read yet/)
    await vi.waitFor(() => expect(calls('watch').some((c) => c.resource === 'virtualmachineinstances')).toBe(true))
    expect(drainMessage('kestrel')).toMatch(/have not been read yet/)
  })

  it('says so when some machines are out of sight', async () => {
    await start({ gateway: { 'access.review': ({ params }) => params.checks.map((c: any) => ({ allowed: c.resource !== 'virtualmachineinstances' || !!c.namespace })) } })
    await loaded()
    expect(drainMessage('heron')).toMatch(/There may be more: you do not see the VMs of every namespace\.$/)
  })
})

it('shows the node object as it is', async () => {
  await start()
  expect(registry.panels.filter((p) => p.kind === 'node').map((p) => p.id)).toEqual(['summary', 'guests', 'capabilities', 'labels', 'pods', 'conditions', 'events', 'yaml', 'usb'])
})
