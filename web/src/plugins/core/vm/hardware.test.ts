import { beforeEach, expect, it, vi } from 'vitest'
import type { KObject } from '@/api/types'
import { closeDialog, dialogState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { calls, theCluster } from '@/test/gateway'
import { dataVolume, NAMESPACE, pvc, vm, vmi } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import type { ObjectContext } from '@/plugins/registry'
import * as hardware from './hardware'

const APP = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'app' }
let ctx: ObjectContext

/** The VM `app`, its template changed by `spec`; running when it has an instance. */
async function machine(spec: object = {}, { running = false, instance = {}, extra = {} }: { running?: boolean; instance?: object; extra?: object } = {}) {
  const objects = () => [vm('app', { ...extra, spec: { template: { spec }, ...(extra as any).spec } }), dataVolume('app-root'), pvc('app-root'), ...(running ? [vmi('app', instance)] : [])]
  await startApp({ objects })
  ctx = contextOf({ kind: 'vm', name: 'app', namespace: NAMESPACE }, theCluster().objects)
}
const app = () => theCluster().get(APP) as KObject
const spec = () => app().spec.template.spec

/** The dialog `edit` opens. */
async function opened(edit: () => unknown) {
  dialogState.stack.splice(0)
  void edit()
  await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
  return dialogState.stack[0].props as any
}
async function save(edit: () => unknown, values: object) {
  const { current, submit } = await opened(edit)
  await submit({ ...current(), ...values })
}
const answer = (options: Record<string, boolean> = {}) => closeDialog(dialogState.stack[0].id, { options })
const problem = (dialog: any, key: string, value: unknown) => dialog.fields.find((f: any) => f.key === key).validate(value)

beforeEach(() => machine())

it('takes whole processors, as many as the machine can have', async () => {
  const dialog = await opened(() => hardware.editCpu(ctx))
  expect([problem(dialog, 'sockets', 1), problem(dialog, 'cores', 256), problem(dialog, 'threads', 8)]).toEqual([null, null, null])
  expect([problem(dialog, 'sockets', 65), problem(dialog, 'cores', 1.5), problem(dialog, 'threads', '')]).toEqual(['Use a whole number, from 1 to 64', 'Use a whole number, from 1 to 256', 'Use a whole number, from 1 to 8'])
})

it('does not quietly overcommit a VM whose size was only a request', async () => {
  await machine({ domain: { memory: null, resources: { requests: { memory: '4Gi' } } } })
  expect((await opened(() => hardware.editMemory(ctx))).current()).toMatchObject({ guest: '4Gi', request: '' })
  await save(() => hardware.editMemory(ctx), { guest: '8Gi' })
  expect(spec().domain).toMatchObject({ memory: { guest: '8Gi' }, resources: { requests: {} } })
  expect(spec().domain.resources.requests).toEqual({})
})
