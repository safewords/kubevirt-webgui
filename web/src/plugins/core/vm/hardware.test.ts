import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KObject } from '@/api/types'
import { closeDialog, dialogState, toastState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { type Answer, calls, fail, finishTask, startTask, theCluster } from '@/test/gateway'
import { useTasks } from '@/stores/tasks'
import { dataVolume, NAMESPACE, pvc, vm, vmi } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import type { ObjectContext } from '@/plugins/registry'
import * as hardware from './hardware'

const APP = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'app' }
const DISK = { namespace: NAMESPACE, name: 'app-root' }
let ctx: ObjectContext

/** The VM `app`, its template changed by `spec`; running when it has an instance. */
async function machine(spec: object = {}, { running = false, instance = {}, extra = {}, gateway = {} }: { running?: boolean; instance?: object; extra?: object; gateway?: Record<string, Answer> } = {}) {
  const objects = () => [vm('app', { ...extra, spec: { template: { spec }, ...(extra as any).spec } }), dataVolume('app-root'), pvc('app-root'), ...(running ? [vmi('app', instance)] : [])]
  await startApp({ objects, gateway })
  useTasks().start()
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

describe('removing a disk', () => {
  const unplug = { 'vm.volume.remove': () => startTask('vm.volume.remove', { kind: 'VirtualMachine', namespace: NAMESPACE, name: 'app' }) }

  it.each([
    ['ok', 2],
    ['error', 0],
  ] as const)('destroys a hot-plugged one only after the guest let go of it (%s)', async (outcome, deleted) => {
    await machine({}, { running: true, gateway: unplug })
    void hardware.removeDisk(ctx, 'root', true)
    await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
    answer({ destroy: true })
    await vi.waitFor(() => expect(useTasks().running).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls('resource.delete')).toEqual([])
    finishTask(useTasks().running[0].id, outcome)
    await vi.waitFor(() => expect(calls('resource.delete')).toHaveLength(deleted))
    expect(calls('resource.delete').map(({ name, namespace }) => ({ name, namespace }))).toEqual(Array(deleted).fill(DISK))
  })

  it('keeps the data of one that could not be unplugged, or whose data was not asked for', async () => {
    for (const [gateway, options] of [[{ 'vm.volume.remove': fail(409, 'Conflict', 'the guest is busy') }, { destroy: true }], [unplug, {}]] as const) {
      await machine({}, { running: true, gateway })
      const removed = hardware.removeDisk(ctx, 'root', true)
      await vi.waitFor(() => expect(dialogState.stack.at(-1)?.props.title).toBe('Remove disk root from app'))
      closeDialog(dialogState.stack.at(-1)!.id, { options })
      await removed
      expect(calls('resource.delete')).toEqual([])
    }
  })

  it('takes it out of the definition, and says when the data of a running VM goes', async () => {
    await machine({ volumes: [{ name: 'root', dataVolume: { name: 'app-root' } }, { name: 'data', persistentVolumeClaim: { claimName: 'app-root' } }] }, { running: true, extra: { spec: { dataVolumeTemplates: [{ metadata: { name: 'app-root' } }, { metadata: { name: 'other' } }] } } })
    void hardware.removeDisk(ctx, 'root', false)
    await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
    expect(dialogState.stack[0].props).toMatchObject({ message: expect.stringContaining('stays attached until it restarts'), options: [{ hint: expect.stringContaining('the data goes when it stops') }] })
    answer({ destroy: true })
    await vi.waitFor(() => expect(calls('resource.delete')).toHaveLength(2))
    expect(spec().volumes).toEqual([{ name: 'data', persistentVolumeClaim: { claimName: 'app-root' } }])
    expect(app().spec.dataVolumeTemplates).toEqual([{ metadata: { name: 'other' } }])
  })

  it('does not promise a wait for an instance that has finished', async () => {
    await machine({}, { running: true, instance: { status: { phase: 'Succeeded' } } })
    void hardware.removeDisk(ctx, 'root', false)
    await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
    expect(dialogState.stack[0].props.message).toBe('Detach root (DataVolume app-root) from app.')
  })
})

it('refuses a place in the boot order that is not one, or is taken', async () => {
  await machine({ domain: { devices: { disks: [{ name: 'root', bootOrder: 1, disk: {} }, { name: 'data', disk: {} }], interfaces: [{ name: 'default', bootOrder: 2 }] } } })
  const dialog = await opened(() => hardware.editDisk(ctx, 'data'))
  expect(['', 3, 0, 1.5, 1, 2].map((v) => problem(dialog, 'bootOrder', v))).toEqual([null, null, 'Use a whole number, 1 or more', 'Use a whole number, 1 or more', 'root has that place already', 'default has that place already'])
})

it('offers the bus a disk has, also when it is an unusual one', async () => {
  await machine({ domain: { devices: { disks: [{ name: 'iso', cdrom: { bus: 'usb' } }] } } })
  const buses = (await opened(() => hardware.editDisk(ctx, 'iso'))).fields[0].options
  expect(buses.map((o: any) => o.value)).toEqual(['sata', 'scsi', 'usb'])
})

it('keeps the model of a watchdog it changes', async () => {
  await machine({ domain: { devices: { watchdog: { name: 'dog', diag288: { action: 'poweroff' } } } } })
  expect((await opened(() => hardware.editWatchdog(ctx))).current()).toEqual({ action: 'poweroff' })
  await save(() => hardware.editWatchdog(ctx), { action: 'reset' })
  expect(spec().domain.devices.watchdog).toEqual({ name: 'dog', diag288: { action: 'reset' } })
  await machine()
  await save(() => hardware.editWatchdog(ctx), { action: 'shutdown' })
  expect(spec().domain.devices.watchdog).toEqual({ name: 'watchdog', i6300esb: { action: 'shutdown' } })
})

it('grows a disk, from the size already asked for', async () => {
  const growing = pvc('app-root', { spec: { resources: { requests: { storage: '60Gi' } } } })
  const dialog = await opened(() => hardware.resizeDisk(ctx, 'root', growing))
  expect(dialog.current()).toEqual({ size: '60Gi' })
  expect(['50Gi', '60Gi', '80Gi', 'big'].map((v) => problem(dialog, 'size', v))).toEqual(['Must be larger than 60.0 GiB', 'Must be larger than 60.0 GiB', null, expect.any(String)])
  await dialog.submit({ size: ' 80Gi ' })
  expect(calls('resource.patch').at(-1)).toMatchObject({ resource: 'persistentvolumeclaims', ...DISK, patch: { spec: { resources: { requests: { storage: '80Gi' } } } } })
  closeDialog(dialogState.stack[0].id, { size: '80Gi' })
  await vi.waitFor(() => expect(toastState.toasts.at(-1)?.message).toBe('app-root is growing to 80Gi'))
})

it('leaves a VM without network once its last device is removed', async () => {
  const lan = [{ name: 'lan', multus: { networkName: 'vlan-20' } }]
  for (const [name, others, left] of [['default', lan, undefined], ['default', [], false]] as const) {
    await machine({ domain: { devices: { interfaces: [{ name: 'default' }, ...others.map(({ name }) => ({ name }))] } }, networks: [{ name: 'default', pod: {} }, ...others] })
    const removed = hardware.removeNic(ctx, name)
    await vi.waitFor(() => expect(dialogState.stack[0]?.props.title).toBe(`Remove network device ${name} from app`))
    answer()
    await removed
    expect(spec().domain.devices.autoattachPodInterface).toBe(left)
    expect(spec().networks).toEqual(others)
  }
})

it('switches on a TPM that is written down but off', async () => {
  await machine({ domain: { devices: { tpm: { enabled: false } } } })
  expect(hardware.hardwareRows(spec(), null, { pvc: () => null }, false).some((r) => r.kind === 'tpm')).toBe(false)
  await save(() => hardware.setTpm(ctx, true), { persistent: true })
  expect(spec().domain.devices.tpm).toEqual({ persistent: true })
})
