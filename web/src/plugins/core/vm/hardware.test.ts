import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KObject } from '@/api/types'
import { closeDialog, dialogState, toastState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { type Answer, calls, fail, finishTask, startTask, theCluster } from '@/test/gateway'
import { useTasks } from '@/stores/tasks'
import { dataVolume, NAMESPACE, pvc, vm, vmi } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'
import { useInventory } from '@/plugins/core/inventory'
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
  look()
}
/** The screen shows what the cluster has now. */
const look = () => void (ctx = contextOf({ kind: 'vm', name: 'app', namespace: NAMESPACE }, theCluster().objects))
const app = () => theCluster().get(APP) as KObject
const spec = () => app().spec.template.spec

/** The dialog `edit` opens. */
async function opened(edit: () => unknown) {
  dialogState.stack.splice(0)
  look()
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

  it('says which other VM would lose the data', async () => {
    const other = vm('second', { spec: { template: { spec: { volumes: [{ name: 'data', persistentVolumeClaim: { claimName: 'app-root' } }] } } } })
    await startApp({ objects: () => [vm('app'), other] })
    look()
    await vi.waitFor(() => expect(useInventory().vms).toHaveLength(2))
    expect((await opened(() => hardware.removeDisk(ctx, 'root', false))).options[0].hint).toBe('Used by second as well, which would lose it. Otherwise the disk is kept and can be attached again.')
  })

  it('has nothing to destroy of a disk without a claim, and does nothing when cancelled', async () => {
    await machine({ domain: { devices: { disks: [{ name: 'image', disk: {} }] } }, volumes: [{ name: 'image', containerDisk: { image: 'example.com/disk:1' } }] })
    let done!: Promise<void>
    expect(await opened(() => (done = hardware.removeDisk(ctx, 'image', false)))).toMatchObject({ options: [], message: expect.stringMatching(/ from app\.$/) })
    closeDialog(dialogState.stack[0].id)
    await done
    expect(calls('resource.patch')).toEqual([])
  })

  const claimOnly = { volumes: [{ name: 'root', persistentVolumeClaim: { claimName: 'app-root' } }] }
  it.each([
    ['is gone already', {}, 404, 'success'],
    ['is gone already, made by the VM', null, 404, 'success'],
    ['may not be destroyed', claimOnly, 403, 'error'],
    ['may not be destroyed, made by the VM', null, 403, 'error'],
  ])('says how it went when its data %s', async (_name, spec, status, kind) => {
    await machine(spec ?? {}, { gateway: { 'resource.delete': fail(status, 'No', 'no') } })
    let done!: Promise<void>
    await opened(() => (done = hardware.removeDisk(ctx, 'root', false)))
    answer({ destroy: true })
    await done
    expect(calls('resource.delete')).toHaveLength(status === 404 ? 2 : 1)
    expect(toastState.toasts.at(-1)).toMatchObject({ kind, title: 'Destroy app-root' })
  })

  it('destroys nothing when the VM could not be changed', async () => {
    await machine({}, { gateway: { 'resource.patch': fail(422, 'Invalid', 'no') } })
    let done!: Promise<void>
    await opened(() => (done = hardware.removeDisk(ctx, 'root', false)))
    answer({ destroy: true })
    await done
    expect(calls('resource.delete')).toEqual([])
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
  expect((await opened(() => hardware.resizeDisk(ctx, 'root', pvc('app-root', { spec: { resources: null } })))).current()).toEqual({ size: '' })
  dialogState.stack.splice(0)
  void hardware.resizeDisk(ctx, 'root', growing)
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

describe('the table', () => {
  const values = (template: object, instance: object | null = null, { claim, typed = false }: { claim?: KObject; typed?: boolean } = {}) =>
    Object.fromEntries(hardware.hardwareRows(template, instance as KObject | null, { pvc: () => claim ?? null }, typed).map((r) => [r.id, r]))
  const value = (template: object, id: string, ...rest: [any?, any?]) => values(template, ...rest)[id].value

  it('reads a VM that says next to nothing', () => {
    const rows = values({})
    expect(Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.value]))).toEqual({ memory: 'not set', cpu: '1 (1 socket, 1 core, 1 thread)', firmware: 'SeaBIOS', machine: 'q35 (cluster default)', display: 'VGA (VNC) · serial console' })
    expect(Object.keys(values(undefined as never))).toHaveLength(5)
    expect(values({}, null, { typed: true }).memory.editable).toBe(false)
  })

  it('knows that arm64 boots by UEFI without being asked', () => {
    expect(value({ architecture: 'arm64' }, 'firmware')).toBe('UEFI')
  })

  it('tells what the guest sees from what is reserved', () => {
    expect(value({ domain: { memory: { guest: '4Gi', hugepages: { pageSize: '2Mi' } }, resources: { requests: { memory: '2Gi' } } } }, 'memory')).toBe('4.0 GiB (request 2Gi) · hugepages 2Mi')
    expect(value({ domain: { memory: { guest: '4Gi' }, resources: { requests: { memory: '4Gi' } } } }, 'memory')).toBe('4.0 GiB')
    expect(value({ domain: { resources: { requests: { memory: '2Gi' } } } }, 'memory')).toBe('2.0 GiB')
  })

  it('counts processors', () => {
    expect(value({ domain: { cpu: { sockets: 2, cores: 4, threads: 2, model: 'EPYC', dedicatedCpuPlacement: true } } }, 'cpu')).toBe('16 (2 sockets, 4 cores, 2 threads) [EPYC] · dedicated')
  })

  it('names the firmware, machine and display', () => {
    const firmware = (efi: object) => value({ domain: { firmware: { bootloader: { efi } } } }, 'firmware')
    expect([firmware({}), firmware({ secureBoot: false }), firmware({ persistent: true })]).toEqual(['OVMF (UEFI), secure boot', 'OVMF (UEFI)', 'OVMF (UEFI), secure boot, persistent variables'])
    expect(value({ domain: { machine: { type: 'pc-q35' } } }, 'machine')).toBe('pc-q35')
    expect(value({ domain: { devices: { autoattachGraphicsDevice: false, autoattachSerialConsole: false } } }, 'display')).toBe('none')
  })

  it('says what is not in the running instance yet', () => {
    const then = (domain: object, extra: object = {}) => ({ spec: { domain, ...extra } })
    const pending = (template: object, instance: object) => Object.values(values(template, instance)).filter((r) => r.pending).map((r) => r.id)
    const disk = { name: 'root', disk: {} }
    const nic = { name: 'lan', bridge: {} }
    const template = { domain: { memory: { guest: '4Gi' }, cpu: { cores: 2 }, devices: { disks: [disk], interfaces: [nic] } } }
    expect(pending(template, then({ resources: { requests: { memory: '2Gi' } }, cpu: {} }))).toEqual(['memory', 'cpu', 'disk:root', 'nic:lan'])
    expect(pending(template, then({ memory: { guest: '4096Mi' }, cpu: { sockets: 2, cores: 1, threads: 1 }, devices: { interfaces: [nic] } }, { volumes: [{ name: 'root' }] }))).toEqual([])
    // An instance that says nothing about it does not differ.
    expect(pending({ domain: template.domain }, then({}, { volumes: [{ name: 'root' }] }))).toEqual(['nic:lan'])
  })

  it('describes each disk', () => {
    const template = {
      domain: {
        devices: {
          disks: [
            { name: 'root', bootOrder: 1, cache: 'none', serial: 'S1', disk: { bus: 'virtio', readonly: true } },
            { name: 'iso', cdrom: { bus: 'sata' } },
            { name: 'san', lun: { bus: 'scsi' } },
            { name: 'seed', disk: { bus: 'virtio' } },
            { name: 'image', disk: { bus: 'virtio' } },
          ],
        },
      },
      volumes: [{ name: 'root', persistentVolumeClaim: { claimName: 'app-root' } }, { name: 'seed', cloudInitNoCloud: {} }, { name: 'image', containerDisk: { image: 'example.com/disk:1' } }],
    }
    const rows = values(template, { status: { volumeStatus: [{ name: 'root', hotplugVolume: {} }, { name: 'iso' }] } }, { claim: pvc('app-root', { spec: { storageClassName: 'fast' } }) })
    expect(rows['disk:root']).toMatchObject({ label: 'Hard Disk (virtio: root)', hotplugged: true, resizable: true })
    expect(rows['disk:root'].value).toBe('PVC app-root, size=40.0 GiB, class=fast, boot=1, cache=none, serial=S1, read-only')
    expect(rows['disk:iso']).toMatchObject({ label: 'CD/DVD Drive (sata: iso)', hotplugged: false, resizable: false })
    expect(rows['disk:san'].label).toBe('LUN (scsi: san)')
    expect(rows['disk:image'].value).toContain('example.com/disk:1')
    expect(value(template, 'disk:root', null, { claim: { metadata: { name: 'app-root' }, spec: { resources: { requests: { storage: '60Gi' } } } } })).toContain('size=60.0 GiB')
  })

  it('describes each network device', () => {
    const template = { domain: { devices: { interfaces: [{ name: 'lan', bridge: {}, state: 'down' }, { name: 'default', masquerade: {}, model: 'e1000', macAddress: '02:00:00:00:00:01' }] } }, networks: [{ name: 'lan', multus: { networkName: 'vlan-20' } }, { name: 'default', pod: {} }] }
    expect(value(template, 'nic:lan')).toMatch(/^virtio, .*vlan-20, bridge, link down$/)
    expect(value(template, 'nic:default')).toMatch(/^e1000, mac=02:00:00:00:00:01, .*masquerade$/)
    expect(value(template, 'nic:lan', { status: { interfaces: [{ name: 'lan', mac: '02:00:00:00:00:02' }] } })).toContain('mac=02:00:00:00:00:02')
  })

  it('describes the smaller devices', () => {
    const devices = (d: object) => values({ domain: { devices: d } })
    expect(devices({ tpm: { persistent: true } }).tpm.value).toBe('v2.0, persistent')
    expect(devices({ tpm: {} }).tpm.value).toBe('v2.0, ephemeral')
    expect(devices({ watchdog: { name: 'dog', i6300esb: { action: 'poweroff' } } }).watchdog.value).toBe('i6300esb, action=poweroff')
    expect(devices({ watchdog: { name: 'dog' } }).watchdog.value).toBe('i6300esb, action=reset')
    expect(devices({ inputs: [{ name: 'a', type: 'tablet' }, { name: 'b', type: 'keyboard', bus: 'virtio' }] })).toMatchObject({ 'input:a': { value: 'tablet on usb' }, 'input:b': { value: 'keyboard on virtio' } })
  })
})

describe('the editors', () => {
  const EDITORS = {
    memory: () => hardware.editMemory(ctx),
    cpu: () => hardware.editCpu(ctx),
    firmware: () => hardware.editFirmware(ctx),
    machine: () => hardware.editMachine(ctx),
    display: () => hardware.editDisplay(ctx),
    disk: () => hardware.editDisk(ctx, 'root'),
    tpm: () => hardware.setTpm(ctx, true),
    watchdog: () => hardware.editWatchdog(ctx),
    nic: () => hardware.editNic(ctx, 'default'),
    'a new nic': () => hardware.editNic(ctx),
  }
  const domain = () => spec().domain

  it.each(Object.entries(EDITORS))('%s says that it was saved, and nothing when it was cancelled', async (_name, edit) => {
    for (const [result, toasts] of [[undefined, 0], [{}, 1]] as const) {
      toastState.toasts.splice(0)
      dialogState.stack.splice(0)
      const done = edit()
      await vi.waitFor(() => expect(dialogState.stack).toHaveLength(1))
      closeDialog(dialogState.stack[0].id, result)
      await done
      expect(toastState.toasts).toHaveLength(toasts)
    }
    expect(toastState.toasts[0].message).toContain('apply when it restarts')
  })

  it.each(Object.entries(EDITORS).slice(0, 8))('%s changes nothing by saving what it shows', async (name, edit) => {
    await machine({ domain: { memory: { guest: '4Gi' }, cpu: { sockets: 1, cores: 2, threads: 1 }, machine: { type: 'q35' }, firmware: { bootloader: { bios: {} } }, devices: { disks: [{ name: 'root', disk: { bus: 'virtio' } }], inputs: null, tpm: { persistent: true }, watchdog: { name: 'watchdog', i6300esb: { action: 'reset' } } } } })
    const before = JSON.parse(JSON.stringify(spec()))
    await save(edit, {})
    /** Without what is null or empty: a patch may leave those behind. */
    const clean = (value: any): any => (Array.isArray(value) ? value.map(clean) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'bios' ? 'there' : clean(v)]).filter(([, v]) => v !== null && !(typeof v === 'object' && !Object.keys(v).length))) : value)
    expect(clean(spec()), name).toEqual(clean(before))
  })

  it('memory: takes a request, hugepages and an overcommit, and takes them away again', async () => {
    const dialog = await opened(EDITORS.memory)
    expect([problem(dialog, 'request', ''), problem(dialog, 'request', '2Gi'), problem(dialog, 'request', '2'), problem(dialog, 'guest', '')]).toEqual([null, null, expect.any(String), expect.any(String)])
    await save(EDITORS.memory, { guest: ' 8Gi ', request: ' 2Gi ', hugepages: '2Mi', overhead: true })
    expect(domain()).toMatchObject({ memory: { guest: '8Gi', hugepages: { pageSize: '2Mi' } }, resources: { requests: { memory: '2Gi' }, overcommitGuestOverhead: true } })
    expect((await opened(EDITORS.memory)).current()).toEqual({ guest: '8Gi', request: '2Gi', hugepages: '2Mi', overhead: true })
    await save(EDITORS.memory, { request: '', hugepages: '', overhead: false })
    expect(domain().memory).toEqual({ guest: '8Gi' })
    expect(domain().resources).not.toHaveProperty('overcommitGuestOverhead')
  })

  it('processors: starts at one of each, and isolates only what is pinned', async () => {
    await machine({ domain: null })
    expect((await opened(EDITORS.cpu)).current()).toEqual({ sockets: 1, cores: 1, threads: 1, model: '', dedicated: false, isolate: false })
    expect((await opened(EDITORS.memory)).current()).toMatchObject({ guest: '2Gi' })
    expect((await opened(EDITORS.display)).current()).toEqual({ graphics: true, serial: true, tablet: false })
    await save(EDITORS.cpu, { cores: 4, model: ' EPYC ', dedicated: true, isolate: true })
    expect(domain().cpu).toEqual({ sockets: 1, cores: 4, threads: 1, model: 'EPYC', dedicatedCpuPlacement: true, isolateEmulatorThread: true })
    const isolate = (await opened(EDITORS.cpu)).fields.find((f: any) => f.key === 'isolate')
    expect([isolate.visible({ dedicated: true }), isolate.visible({ dedicated: false })]).toEqual([true, false])
    await save(EDITORS.cpu, { model: '', dedicated: false })
    expect(domain().cpu).toEqual({ sockets: 1, cores: 4, threads: 1 })
  })

  it('firmware: secure boot brings SMM, and only UEFI has it', async () => {
    await save(EDITORS.firmware, { loader: 'efi', secureBoot: true, persistent: true })
    expect(domain()).toMatchObject({ firmware: { bootloader: { efi: { secureBoot: true, persistent: true } } }, features: { smm: { enabled: true } } })
    const dialog = await opened(EDITORS.firmware)
    expect(dialog.current()).toEqual({ loader: 'efi', secureBoot: true, persistent: true })
    for (const key of ['secureBoot', 'persistent']) expect(['efi', 'bios'].map((loader) => dialog.fields.find((f: any) => f.key === key).visible({ loader }))).toEqual([true, false])
    await save(EDITORS.firmware, { secureBoot: false, persistent: false })
    expect(domain().firmware.bootloader).toEqual({ efi: { secureBoot: false } })
    await save(EDITORS.firmware, { loader: 'bios' })
    expect(domain().firmware.bootloader).toEqual({ bios: {} })
  })

  it('machine: empty is the cluster default', async () => {
    await save(EDITORS.machine, { type: ' q35 ' })
    expect(domain().machine).toEqual({ type: 'q35' })
    await save(EDITORS.machine, { type: ' ' })
    expect(domain()).not.toHaveProperty('machine')
    expect((await opened(EDITORS.machine)).current()).toEqual({ type: '' })
  })

  it('display: adds one tablet and leaves the other inputs', async () => {
    const keyboard = { name: 'keys', type: 'keyboard', bus: 'usb' }
    await machine({ domain: { devices: { inputs: [keyboard] } } })
    await save(EDITORS.display, { graphics: false, serial: false, tablet: true })
    await save(EDITORS.display, { tablet: true })
    expect(domain().devices).toMatchObject({ autoattachGraphicsDevice: false, autoattachSerialConsole: false, inputs: [keyboard, { name: 'tablet', type: 'tablet', bus: 'usb' }] })
    await save(EDITORS.display, { graphics: true, serial: true, tablet: false })
    expect(domain().devices.inputs).toEqual([keyboard])
    expect(domain().devices).not.toHaveProperty('autoattachGraphicsDevice')
    await machine({ domain: { devices: { inputs: null } } })
    await save(EDITORS.display, { tablet: true })
    await save(EDITORS.display, { tablet: false })
    expect(domain().devices).not.toHaveProperty('inputs')
  })

  it('disk: sets what is filled in and takes away what is emptied', async () => {
    const full = { bus: 'scsi', bootOrder: 2, cache: 'none', io: 'native', serial: 'S1', readonly: true, iothread: true }
    await machine({ domain: { devices: { disks: [{ name: 'root' }, { name: 'iso', cdrom: { bus: 'sata' } }] } } })
    await save(EDITORS.disk, { ...full, serial: ' S1 ' })
    expect(domain().devices.disks[0]).toEqual({ name: 'root', disk: { bus: 'scsi', readonly: true }, bootOrder: 2, cache: 'none', io: 'native', serial: 'S1', dedicatedIOThread: true })
    expect((await opened(EDITORS.disk)).current()).toEqual(full)
    await save(EDITORS.disk, { bootOrder: '', cache: '', io: '', serial: '', readonly: false, iothread: false })
    expect(domain().devices.disks[0]).toEqual({ name: 'root', disk: { bus: 'scsi' } })

    const iso = () => hardware.editDisk(ctx, 'iso')
    await save(iso, { bus: 'scsi' })
    expect(domain().devices.disks[1]).toEqual({ name: 'iso', cdrom: { bus: 'scsi' } })
    const shown = (dialog: any) => dialog.fields.filter((f: any) => !f.visible || f.visible({})).map((f: any) => f.key)
    const [drive, disk] = [await opened(iso), await opened(EDITORS.disk)]
    expect(drive.title).toBe('Edit CD/DVD Drive iso')
    expect([shown(drive), shown(disk)]).toEqual([['bus', 'bootOrder', 'serial'], ['bus', 'bootOrder', 'cache', 'io', 'serial', 'readonly', 'iothread']])
  })

  it('disk: says so when it has been removed', async () => {
    await machine({ domain: { devices: { disks: [{ name: 'root', disk: {} }] } } })
    const { current, submit } = await opened(EDITORS.disk)
    Object.assign(ctx.object!.spec.template.spec.domain.devices, { disks: [] })
    expect(current()).toMatchObject({ bus: 'virtio' })
    await expect(submit(current())).rejects.toThrow('the disk no longer exists')
    dialogState.stack.splice(0)
    await EDITORS.disk()
    expect(dialogState.stack).toEqual([])
  })
})

describe('removing the smaller devices', () => {
  const list = [{ name: 'one' }, { name: 'two' }]
  const REMOVALS = {
    gpus: () => hardware.removeListDevice(ctx, 'gpus', 'one', 'GPU'),
    tpm: () => hardware.setTpm(ctx, false),
    watchdog: () => hardware.editWatchdog(ctx, true),
    interfaces: () => hardware.removeNic(ctx, 'one'),
  }

  it.each(Object.entries(REMOVALS))('%s: only once that is confirmed, naming the VM', async (kind, remove) => {
    await machine({ domain: { devices: { gpus: list, tpm: {}, watchdog: { name: 'dog' }, interfaces: list } } })
    for (const sure of [false, true]) {
      const done = remove()
      await vi.waitFor(() => expect(dialogState.stack.at(-1)?.props).toMatchObject({ title: expect.stringMatching(/^Remove .* from app$/), danger: true, confirmText: 'Remove' }))
      closeDialog(dialogState.stack.at(-1)!.id, sure ? { options: {} } : undefined)
      await done
      expect(calls('resource.patch')).toHaveLength(sure ? 1 : 0)
    }
    expect(spec().domain.devices[kind]).toEqual(Array.isArray(spec().domain.devices[kind]) ? [{ name: 'two' }] : undefined)
  })

  it('keeps a TPM without a memory that way', async () => {
    await save(() => hardware.setTpm(ctx, true), { persistent: false })
    expect(spec().domain.devices.tpm).toEqual({})
  })

  it('leaves no empty list, nor minds that there is none', async () => {
    for (const inputs of [[{ name: 'tablet' }], null]) {
      await machine({ domain: { devices: { inputs } } })
      const done = hardware.removeListDevice(ctx, 'inputs', 'tablet', 'input device')
      await vi.waitFor(() => expect(dialogState.stack).not.toHaveLength(0))
      closeDialog(dialogState.stack.at(-1)!.id, { options: {} })
      await done
      expect(spec().domain.devices.inputs ?? undefined).toBeUndefined()
    }
  })

  it('adds and removes the random number device at once', async () => {
    await hardware.setRng(ctx, true)
    expect(spec().domain.devices.rng).toEqual({})
    await hardware.setRng(ctx, false)
    expect(spec().domain.devices).not.toHaveProperty('rng')
  })
})

it('resizes only what a claim is behind', async () => {
  await machine({ volumes: [{ name: 'root', containerDisk: { image: 'x' } }, { name: 'data', persistentVolumeClaim: { claimName: 'gone' } }] })
  for (const name of ['root', 'data']) {
    toastState.toasts.splice(0)
    await hardware.resizeDisk(ctx, name, null)
    expect(toastState.toasts[0]).toMatchObject({ kind: 'warning', message: expect.stringContaining('persistent volume claim') })
  }
})
