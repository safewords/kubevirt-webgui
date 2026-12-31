import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import { registry } from '@/plugins/registry'
import { closeDialog, dialogState, toastState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { type Answer, calls, never, startTask, theCluster } from '@/test/gateway'
import { condition, dataVolume, NAMESPACE, pvc, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import { useInventory } from '@/plugins/core/inventory'
import CloneDialog from './CloneDialog.vue'
import MigrateDialog from './MigrateDialog.vue'
import SnapshotDialog from './SnapshotDialog.vue'
import TagsDialog from './TagsDialog.vue'

const on = (name: string, namespace = NAMESPACE) => contextOf({ kind: 'vm', name, namespace }, theCluster().objects)
const action = (id: string) => registry.actions.find((a) => a.kind === 'vm' && a.id === id)!
const enabled = (id: string, ctx: ObjectContext) => action(id).enabled!(ctx)
const dialog = () => dialogState.stack.at(-1)!
const answer = (result?: unknown) => closeDialog(dialog().id, result)
const asked = () => vi.waitFor(() => expect(dialogState.stack).toHaveLength(1)).then(() => dialog().props as any)

const POWER = ['start', 'shutdown', 'stop', 'reboot', 'restart', 'reset', 'pause', 'resume']
const started: Answer = ({ params }) => startTask('vm', { kind: 'VirtualMachine', namespace: params.namespace, name: params.name })
const gateway = Object.fromEntries([...POWER, 'delete'].map((a) => [`vm.${a}`, started]))

/** Start with `objects`, on the VM `app`. */
async function machine(...objects: any[]) {
  await startApp({ objects: () => objects, gateway })
  return on('app')
}
const printed = (printableStatus: string, extra: object = {}) => vm('app', { ...extra, status: { printableStatus } })
const instance = (status: object = {}, spec: object = {}) => vmi('app', { spec, status })

beforeEach(async () => {
  dialogState.stack.splice(0)
  toastState.toasts.splice(0)
  await startApp({ gateway })
})
afterEach(() => vi.restoreAllMocks())

it('acts on the VM it asked about, though another one is on screen by then', async () => {
  const screen = reactive(on('web-1')) as ObjectContext
  void action('stop').run(screen)
  Object.assign(screen, on('database'))
  answer({ options: {} })
  await vi.waitFor(() => expect(calls('vm.stop')).toEqual([{ namespace: NAMESPACE, name: 'web-1', force: true }]))
})

describe('what can be done with a VM', () => {
  const possible = (ctx: ObjectContext) => [...POWER, 'migrate'].filter((id) => enabled(id, ctx))

  it.each([
    ['running', () => [printed('Running'), instance()], ['shutdown', 'stop', 'reboot', 'restart', 'reset', 'pause', 'migrate']],
    ['stopped', () => [stoppedVm('app')], ['start']],
    ['paused', () => [printed('Paused'), instance({ conditions: [condition('Paused')] })], ['shutdown', 'stop', 'restart', 'resume']],
    ['migrating', () => [printed('Migrating'), instance({ migrationState: {} })], ['shutdown', 'stop', 'restart']],
    ['starting', () => [printed('Starting'), instance({ phase: 'Scheduled' })], ['stop']],
    ['stopping', () => [printed('Stopping'), instance()], ['stop']],
    ['no node has room', () => [printed('ErrorUnschedulable'), instance({ phase: 'Scheduling', nodeName: null })], ['start', 'stop']],
    ['no node has room, and no phase yet', () => [printed('ErrorUnschedulable'), instance({ phase: null, nodeName: null })], ['start', 'stop']],
    ['stuck on a node', () => [printed('ErrImagePull'), instance({ phase: 'Scheduled' })], ['stop']],
    ['crashing, started by hand', () => [printed('CrashLoopBackOff', { spec: { runStrategy: 'Manual' } }), instance({ phase: 'Failed' })], ['start']],
    // KubeVirt starts these again by itself, and refuses to be asked.
    ['crashing, always restarted', () => [printed('CrashLoopBackOff', { spec: { runStrategy: 'Always' } }), instance({ phase: 'Failed' })], ['stop']],
    ['waiting for its disks', () => [printed('Provisioning', { spec: { runStrategy: 'Always' } })], ['stop']],
    // There is no VM to start or stop.
    ['an instance without a VM', () => [instance()], ['reboot', 'reset', 'pause', 'migrate']],
    ['nothing', () => [], []],
  ] as const)('%s', async (_name, objects, expected) => {
    expect(possible(await machine(...objects()))).toEqual(expected)
  })

  it('offers only the consoles it has', async () => {
    const consoles = (ctx: ObjectContext) => ['console-vnc', 'console-serial'].filter((id) => enabled(id, ctx))
    const having = (devices: object) => machine(printed('Running'), instance({}, { domain: { devices } }))
    expect(consoles(await having({}))).toEqual(['console-vnc', 'console-serial'])
    expect(consoles(await having({ autoattachGraphicsDevice: false }))).toEqual(['console-serial'])
    expect(consoles(await having({ autoattachSerialConsole: false }))).toEqual(['console-vnc'])
    expect(consoles(await machine(stoppedVm('app')))).toEqual([])
    expect(consoles(await machine(printed('Running')))).toEqual(['console-vnc', 'console-serial'])
  })

  it('does not remove one that is going already', async () => {
    expect(enabled('delete', await machine(stoppedVm('app')))).toBe(true)
    expect(enabled('delete', await machine(printed('Terminating', { metadata: { deletionTimestamp: '2026-01-01T00:00:00Z' } })))).toBe(false)
    expect(enabled('delete', await machine(instance()))).toBe(true)
  })

  it('shows a VM’s own actions and screens only where there is a VM', async () => {
    const shown = (ctx: ObjectContext) => registry.actions.filter((a) => a.kind === 'vm' && a.visible && a.visible(ctx)).map((a) => a.id)
    const panels = (ctx: ObjectContext) => registry.panels.filter((p) => p.kind === 'vm' && p.when && p.when(ctx)).map((p) => p.id)
    const whole = await machine(stoppedVm('app'))
    expect(shown(whole)).toEqual(expect.arrayContaining(['clone', 'snapshot', 'tags', 'notes', 'delete']))
    expect(panels(whole)).toEqual(expect.arrayContaining(['cloudinit', 'options', 'snapshots']))
    const alone = await machine(instance())
    expect([shown(alone), panels(alone)]).toEqual([[], []])
  })

  it('asks for the right it needs, on this VM', () => {
    const ctx = on('web-1')
    const rights = Object.fromEntries(registry.actions.filter((a) => a.kind === 'vm').map((a) => [a.id, a.access!(ctx) as any]))
    expect(Object.fromEntries(Object.entries(rights).map(([id, { verb, resource, subresource }]) => [id, [verb, resource, subresource].filter(Boolean).join(' ')]))).toMatchObject({
      start: 'update virtualmachines start',
      shutdown: 'update virtualmachines stop',
      stop: 'update virtualmachines stop',
      reboot: 'update virtualmachineinstances softreboot',
      restart: 'update virtualmachines restart',
      reset: 'update virtualmachineinstances reset',
      pause: 'update virtualmachineinstances pause',
      resume: 'update virtualmachineinstances unpause',
      'console-vnc': 'get virtualmachineinstances vnc',
      'console-serial': 'get virtualmachineinstances console',
      migrate: 'create virtualmachineinstancemigrations',
      clone: 'create virtualmachineclones',
      snapshot: 'create virtualmachinesnapshots',
      tags: 'patch virtualmachines',
      notes: 'patch virtualmachines',
      delete: 'delete virtualmachines',
    })
    for (const right of Object.values(rights)) expect(right.namespace).toBe(NAMESPACE)
  })
})

describe('power', () => {
  it.each([
    ['shutdown', 'Shut down', 'power off', false],
    ['stop', 'Stop', 'pulling the power cable', true],
    ['reboot', 'Reboot', 'from inside the guest', undefined],
    ['restart', 'Restart', 'a new instance starts', undefined],
    ['reset', 'Reset', 'without shutting down', true],
  ] as const)('%s says what happens to which VM first, and does nothing when cancelled', async (id, verb, what, danger) => {
    const ctx = on('web-1')
    const cancelled = action(id).run(ctx)
    expect(await asked()).toMatchObject({ title: `${verb} web-1`, confirmText: verb, message: expect.stringContaining(what) })
    expect(!!dialog().props.danger).toBe(!!danger)
    expect(dialog().props.message).toContain('virtual-machines/web-1')
    answer()
    await cancelled
    expect(calls(`vm.${id}`)).toEqual([])
    const done = action(id).run(ctx)
    answer({ options: {} })
    await done
    expect(calls(`vm.${id}`)).toEqual([{ namespace: NAMESPACE, name: 'web-1', ...(id === 'stop' ? { force: true } : {}) }])
  })

  it('says that a paused guest cannot shut down', async () => {
    void action('shutdown').run(on('windows-lab', 'lab'))
    expect((await asked()).message).toContain('Resume it first')
  })

  it('asks before a start that never found a node is thrown away', async () => {
    void action('start').run(on('gpu-trial', 'lab'))
    expect((await asked()).message).toContain('Discard it and start again')
  })

  it('starts, pauses and resumes at once, and once', async () => {
    for (const [id, name] of [['start', 'build-runner'], ['pause', 'web-1'], ['resume', 'web-1']]) {
      const ctx = on(name)
      await Promise.all([action(id).run(ctx), action(id).run(ctx)])
      expect(calls(`vm.${id}`)).toHaveLength(1)
      expect(dialogState.stack).toEqual([])
      await action(id).run(ctx)
      expect(calls(`vm.${id}`)).toHaveLength(2)
    }
    // Another VM does not wait for it.
    await startApp({ gateway: { 'vm.pause': never } })
    void action('pause').run(on('web-1'))
    void action('pause').run(on('database'))
    expect(calls('vm.pause').map((c) => c.name)).toEqual(['web-1', 'database'])
  })
})

describe('removing a VM', () => {
  const volumes = [{ name: 'root', dataVolume: { name: 'app-root' } }, { name: 'data', persistentVolumeClaim: { claimName: 'archive' } }, { name: 'more', persistentVolumeClaim: { claimName: 'archive' } }, { name: 'init', cloudInitNoCloud: {} }]
  const made = { dataVolumeTemplates: [{ metadata: { name: 'app-root' } }] }
  const defined = (list: object[], spec: object = {}) => stoppedVm('app', { spec: { ...spec, template: { spec: { volumes: list } } } })
  const remove = async (options?: object) => {
    const done = action('delete').run(on('app'))
    const props = await asked()
    answer(options && { options })
    await done
    return props
  }

  it('asks for its name, and about the disks that would be kept', async () => {
    await machine(defined(volumes, made), dataVolume('app-root'), pvc('archive'))
    const props = await remove({ disks: false })
    expect(props).toMatchObject({ title: 'Remove app', confirmText: 'Remove', danger: true, typeToConfirm: 'app' })
    expect(props.message).toBe('This deletes the virtual machine virtual-machines/app.\nIts disk app-root was made with it and goes with it, data and all.')
    expect(props.options).toEqual([{ key: 'disks', label: 'Also destroy archive and the data on it', default: true, hint: 'Otherwise kept, to be attached again.' }])
    expect(calls('vm.delete')).toEqual([{ namespace: NAMESPACE, name: 'app', deleteDisks: false }])
  })

  it('does not offer to keep what goes with it anyway', async () => {
    await machine(defined([volumes[0], { name: 'two', dataVolume: { name: 'app-two' } }], { dataVolumeTemplates: [...made.dataVolumeTemplates, { metadata: { name: 'app-two' } }] }), instance())
    const props = await remove({})
    expect(props.message).toBe('This deletes the virtual machine virtual-machines/app, stopping it first.\nIts disks app-root, app-two were made with it and go with it, data and all.')
    expect(props.options).toEqual([])
    expect(calls('vm.delete')).toEqual([{ namespace: NAMESPACE, name: 'app', deleteDisks: true }])
  })

  it('leaves a disk alone that another VM has, unless told otherwise', async () => {
    const other = (name: string, namespace = NAMESPACE) => stoppedVm(name, { metadata: { namespace }, spec: { template: { spec: { volumes: [volumes[1]] } } } })
    await machine(defined([...volumes, { name: 'x', persistentVolumeClaim: { claimName: 'logs' } }]), other('second'), other('elsewhere', 'lab'))
    await vi.waitFor(() => expect(useInventory().vms).toHaveLength(3))
    const props = await remove()
    expect(props.options[0]).toMatchObject({ label: 'Also destroy app-root, archive, logs and the data on them', default: false, hint: 'Used by second as well, which would lose it.' })
    expect(calls('vm.delete')).toEqual([])
    await remove({ disks: true })
    expect(calls('vm.delete')).toEqual([{ namespace: NAMESPACE, name: 'app', deleteDisks: true, sharedToo: true }])
  })
})

it('opens the dialog of each action for this VM', async () => {
  for (const [id, component] of [['migrate', MigrateDialog], ['clone', CloneDialog], ['snapshot', SnapshotDialog], ['tags', TagsDialog]] as const) {
    void action(id).run(on('web-1'))
    await asked()
    expect(dialog()).toMatchObject({ component, props: { ctx: { name: 'web-1' } } })
    answer()
  }
})

it('opens a console in its own window, and says so when the browser does not let it', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(window)
  action('console-vnc').run(on('web-1'))
  action('console-serial').run(on('web-1'))
  expect(open.mock.calls.map(([url]) => url)).toEqual(['/console/virtual-machines/web-1?kind=vnc', '/console/virtual-machines/web-1?kind=serial'])
  expect(toastState.toasts).toEqual([])
  open.mockReturnValue(null)
  action('console-vnc').run(on('web-1'))
  expect(toastState.toasts.at(-1)).toMatchObject({ kind: 'error', title: 'Console of web-1' })
})
