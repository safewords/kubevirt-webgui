import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { startApp } from '@/test/app'
import { calls, theCluster } from '@/test/gateway'
import { contextOf } from '@/test/story'
import { NAMESPACE, pvc, usualObjects } from '@/test/fixtures/objects'
import { useInventory } from '@/plugins/core/inventory'
import { dialogState, toastState } from '@/services/dialogs'
import type { ObjectContext } from '@/plugins/registry'
import ResourceYaml from '@/components/common/ResourceYaml.vue'
import AttachDiskDialog from './AttachDiskDialog.vue'
import CloneDiskDialog from './CloneDiskDialog.vue'
import ResizeDialog from './ResizeDialog.vue'
import { setupDisk } from './index'

const actions: Record<string, any> = {}
const panels: Record<string, any> = {}
setupDisk({ action: (a: any) => (actions[a.id] = a), panel: (p: any) => (panels[p.id] = p) } as any)
const web = () => contextOf({ kind: 'disk', name: 'web-1-root', namespace: NAMESPACE })
const plain = pvc('spare', { metadata: { ownerReferences: null } })
const spare: ObjectContext = { kind: 'disk', name: 'spare', namespace: NAMESPACE, object: plain, related: { dataVolume: null }, synced: true }
const nothing: ObjectContext = { ...spare, object: null }
const gone = () => expect(() => theCluster().get({ apiVersion: 'v1', resource: 'persistentvolumeclaims', namespace: NAMESPACE, name: 'spare' })).toThrow(/not found/)
const top = () => dialogState.stack.at(-1)!

beforeEach(async () => {
  dialogState.stack.splice(0)
  toastState.toasts.splice(0)
  await startApp({ objects: () => [...usualObjects(), plain] })
  await vi.waitFor(() => expect(useInventory().vmis.length).toBeGreaterThan(0))
})

describe('the screens of a disk', () => {
  it('has an import log only when something was imported', () => {
    expect(Object.keys(panels)).toEqual(['summary', 'import', 'snapshots', 'events', 'yaml'])
    expect([panels.import.when(web()), panels.import.when(spare)]).toEqual([true, false])
  })
  it('shows the YAML of the DataVolume, or of the claim without one', () => {
    const shown = (ctx: ObjectContext) => mount(panels.yaml.component, { props: { ctx }, shallow: true }).findComponent(ResourceYaml).props('object')
    expect([shown(web())!.kind, shown(spare)!.kind]).toEqual(['DataVolume', 'PersistentVolumeClaim'])
  })
})

describe('what can be done with a disk', () => {
  it('asks who may, and is off for a disk that is not there', () => {
    const on = web()
    expect(Object.fromEntries(Object.values(actions).map((a) => [a.id, a.access(on)]))).toEqual({
      resize: { verb: 'patch', resource: 'persistentvolumeclaims', namespace: NAMESPACE, name: 'web-1-root' },
      attach: { verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: NAMESPACE },
      clone: { verb: 'create', group: 'cdi.kubevirt.io', resource: 'datavolumes', namespace: NAMESPACE },
      remove: { verb: 'delete', resource: 'persistentvolumeclaims', namespace: NAMESPACE, name: 'web-1-root' },
    })
    const possible = (ctx: ObjectContext) => [actions.resize.enabled(ctx), actions.attach.enabled(ctx), actions.clone.enabled(ctx), actions.remove.visible(ctx)]
    expect([possible(on), possible(nothing)]).toEqual([[true, true, true, true], [false, false, false, false]])
  })
  it('opens its dialogs', () => {
    const on = web()
    for (const [id, component, props] of [['resize', ResizeDialog, { pvc: on.object }], ['attach', AttachDiskDialog, { pvc: on.object, dataVolume: on.related.dataVolume }], ['clone', CloneDiskDialog, { pvc: on.object }]] as const) {
      actions[id].run(on)
      expect([top().component, top().props]).toEqual([component, props])
    }
  })
})

describe('destroying a disk', () => {
  const answer = async (ctx: ObjectContext, yes: unknown) => {
    const done = actions.remove.run(ctx)
    const { props, resolve } = top()
    resolve(yes)
    await done
    return props as any
  }
  it('says who loses it, and removes the DataVolume and its claim', async () => {
    const said = await answer(web(), true)
    expect(said).toMatchObject({ title: 'Destroy disk web-1-root', confirmText: 'Destroy', danger: true, typeToConfirm: 'web-1-root' })
    expect(said.message).toMatch(/and its DataVolume, and the data on it.\n\s*It is still referenced by: web-1. A running VM keeps the volume/)
    expect(calls('resource.delete').map((c) => c.resource)).toEqual(['datavolumes', 'persistentvolumeclaims'])
  })
  it('finds a DataVolume that does not say its version, as in a list', async () => {
    const on = web()
    await answer({ ...on, related: { dataVolume: { ...on.related.dataVolume!, apiVersion: undefined } } }, true)
    expect(calls('resource.delete')[0]).toMatchObject({ apiVersion: 'cdi.kubevirt.io/v1beta1', resource: 'datavolumes' })
  })
  it('says something else about a stopped VM', async () => {
    const said = await answer(contextOf({ kind: 'disk', name: 'build-runner-root', namespace: NAMESPACE }), undefined)
    expect(said.message).toMatch(/build-runner. Those VMs will not start until/)
    expect(calls('resource.delete')).toEqual([])
  })
  it('is fine with a claim that went with its DataVolume, and not with a refusal', async () => {
    expect((await answer(spare, true)).message).toBe(`This permanently deletes ${NAMESPACE}/spare, and the data on it.`)
    gone()
    await answer(spare, true)
    expect(toastState.toasts.map((t) => t.kind)).toEqual(['success', 'success'])
    await startApp({ objects: () => [...usualObjects(), plain], denied: ['delete persistentvolumeclaims'] })
    await answer(spare, true)
    expect(toastState.toasts.at(-1)).toMatchObject({ kind: 'error', title: 'Destroy disk spare' })
  })
})
