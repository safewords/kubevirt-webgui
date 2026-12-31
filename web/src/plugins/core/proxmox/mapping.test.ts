import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { detail, pveDisk, pveNic, windowsServer } from '@/test/fixtures/proxmox'
import { buildImport, dataVolumeName, diskBus, initialModel, isWindows, nicModel, problems, toYaml, warnings, type ImportModel, type PveVmDetail } from './mapping'

const start = (from: PveVmDetail, extra: Partial<ImportModel> = {}, nads: string[] = []) => ({ ...initialModel(from, { namespace: 'lab', cpuModel: 'host-model', nads }), ...extra })
const domainOf = (from: PveVmDetail, extra: Partial<ImportModel> = {}, nads: string[] = []) => buildImport(from, start(from, extra, nads)).vm.spec.template.spec.domain

describe('what the wizard starts with', () => {
  it('takes over what Proxmox had', () => {
    expect(start(detail())).toMatchObject({
      namespace: 'lab', name: 'intranet', description: '', tags: ['web', 'production'], start: false, cpuModel: 'host-model', sockets: 1, cores: 2, memoryMib: 4096,
      firmware: 'bios', secureBoot: false, tpm: false, keepUuid: true, graphics: true, tablet: true, windows: false, clientPassthrough: false,
      disks: [{ key: 'scsi0', include: true, bus: 'scsi' }, { key: 'ide2', include: false, bus: 'sata' }],
      nics: [{ key: 'net0', attach: 'masquerade', model: 'virtio', keepMac: true }],
    })
  })
  it.each([
    ['Accounts Server', 'accounts-server'],
    ['a'.repeat(49) + '.example', 'a'.repeat(49)],
    ['', 'vm-107'],
    ['...', 'vm-107'],
  ])('names it after "%s"', (name, expected) => {
    expect(start(detail({ name })).name).toBe(expected)
  })
  it('keeps only the tags that can be labels', () => {
    expect(start(detail({ tags: ['My Tag', '-', 'x'.repeat(64), 'ok_1'] })).tags).toEqual(['my-tag', 'ok_1'])
  })
  it('follows a missing display only with UEFI: a BIOS guest hangs without one', () => {
    expect(['none', 'serial0', 'std'].map((vga) => [start(detail({ vga, bios: 'ovmf' })).graphics, start(detail({ vga })).graphics])).toEqual([[false, true], [false, true], [true, true]])
  })
  it('puts one NIC on the pod network and the others on a Multus network', () => {
    const attached = (nads: string[]) => start(windowsServer(), {}, nads).nics.map((n) => n.attach)
    expect(attached(['lan', 'dmz'])).toEqual(['masquerade', 'multus:lan', 'multus:lan'])
    expect(attached([])).toEqual(['masquerade', 'none', 'none'])
    expect(start(windowsServer()).nics.map((n) => [n.model, n.keepMac])).toEqual([['e1000e', true], ['virtio', true], ['e1000', false]])
  })
  it('knows Windows, NIC models and buses', () => {
    expect(['win11', 'w2k8', 'wxp', 'wvista', 'l26', undefined].map(isWindows)).toEqual([true, true, true, true, false, false])
    expect([nicModel('rtl8139'), nicModel('vmxnet3'), nicModel('i82551')]).toEqual([{ model: 'rtl8139', changed: false }, { model: 'e1000e', changed: true }, { model: 'e1000', changed: true }])
    expect((['ide', 'sata', 'scsi', 'virtio'] as const).map(diskBus)).toEqual(['sata', 'sata', 'scsi', 'virtio'])
  })
})

describe('the VM it becomes', () => {
  it('has the disks that are copied, in their boot order', () => {
    const source = detail({ disks: [pveDisk('virtio0', { serial: 'root-1' }), pveDisk('scsi1', { serial: 'no good' }), pveDisk('ide2', { media: 'cdrom', sizeBytes: 1000 }), pveDisk('scsi4')], bootOrder: ['ide2', 'gone', 'virtio0', 'net0'] })
    const model = start(source, { description: 'Serves the docs.' })
    model.disks[2].include = true
    model.disks[3].include = false
    Object.assign(model.disks[0], { storageClass: 'fast', volumeMode: 'Block', accessMode: 'ReadWriteMany' })
    const { vm, disks } = buildImport(source, model)
    expect(disks).toEqual([{ key: 'virtio0', dataVolume: 'intranet-virtio0' }, { key: 'scsi1', dataVolume: 'intranet-scsi1' }, { key: 'ide2', dataVolume: 'intranet-ide2' }])
    expect(vm.spec.template.spec.domain.devices.disks).toEqual([
      { name: 'virtio0', disk: { bus: 'virtio' }, bootOrder: 2, serial: 'root-1', dedicatedIOThread: true },
      { name: 'scsi1', disk: { bus: 'scsi' } },
      { name: 'ide2', cdrom: { bus: 'sata', readonly: true }, bootOrder: 1 },
    ])
    expect(vm.spec.dataVolumeTemplates[0]).toEqual({
      metadata: { name: 'intranet-virtio0', annotations: { 'cdi.kubevirt.io/storage.bind.immediate.requested': 'true', 'kubevirt-webgui/proxmox-volume': 'local-lvm:vm-107-disk-virtio0' } },
      spec: { source: { upload: {} }, contentType: 'kubevirt', storage: { resources: { requests: { storage: String(32 * 1024 ** 3) } }, storageClassName: 'fast', volumeMode: 'Block', accessModes: ['ReadWriteMany'] } },
    })
    expect(vm.metadata).toMatchObject({
      name: 'intranet', namespace: 'lab', labels: { 'tags.kubevirt-webgui/web': 'true', 'tags.kubevirt-webgui/production': 'true' },
      annotations: { 'kubevirt-webgui/proxmox-vmid': '107', 'kubevirt-webgui/proxmox-ostype': 'l26' },
    })
    expect(Object.values(vm.metadata.annotations!)).toContain('Serves the docs.')
    expect(vm.spec).toMatchObject({ runStrategy: 'Halted', template: { spec: { terminationGracePeriodSeconds: 180 } } })
    expect(load(toYaml(vm))).toEqual(vm)
  })
  it('leaves out a disk without a size or without a choice', () => {
    const source = detail({ disks: [pveDisk('scsi0', { sizeBytes: undefined }), pveDisk('scsi1')] })
    expect(buildImport(source, start(source, { disks: [start(source).disks[0]] })).disks).toEqual([])
  })
  it('connects the NICs', () => {
    const source = windowsServer()
    const model = start(source, {}, ['lan'])
    model.nics[2].attach = 'none'
    const { domain, networks } = buildImport(source, model).vm.spec.template.spec
    expect(domain.devices.interfaces).toEqual([
      { name: 'net0', model: 'e1000e', masquerade: {}, macAddress: 'bc:24:11:00:00:01', bootOrder: 3 },
      { name: 'net1', model: 'virtio', bridge: {}, macAddress: 'bc:24:11:00:00:02' },
    ])
    expect(networks).toEqual([{ name: 'net0', pod: {} }, { name: 'net1', multus: { networkName: 'lan' } }])
    model.nics = [{ ...model.nics[0], attach: 'bridge', keepMac: false }]
    expect(buildImport(source, model).vm.spec.template.spec.domain.devices.interfaces).toEqual([{ name: 'net0', model: 'e1000e', bridge: {}, bootOrder: 3 }])
    model.nics = []
    expect(buildImport(source, model).vm.spec.template.spec.domain.devices).toMatchObject({ interfaces: [], autoattachPodInterface: false })
  })
  it('gives Windows what Proxmox gave it', () => {
    const domain = domainOf(windowsServer())
    expect(domain).toMatchObject({
      firmware: { bootloader: { efi: { secureBoot: true } }, uuid: '66666666-7777-4888-9999-000000000000', serial: 'SN-1' },
      features: { smm: { enabled: true }, acpi: {}, hyperv: { relaxed: {} } },
      clock: { timezone: 'Europe/Lisbon' },
      devices: { tpm: {}, rng: {}, clientPassthrough: {}, inputs: [{ type: 'tablet', bus: 'usb', name: 'tablet' }] },
    })
    expect(domainOf({ ...windowsServer(), timezone: null }).clock.utc).toEqual({})
    const { features } = domainOf(windowsServer(), { secureBoot: false })
    expect(features).not.toHaveProperty('smm')
    expect(features).toHaveProperty('hyperv')
  })
  it('leaves out what was turned off', () => {
    const domain = domainOf(detail({ ostype: undefined }), { cpuModel: '', keepUuid: false, graphics: false, tablet: false })
    expect(domain).toEqual({
      machine: { type: 'q35' }, cpu: { sockets: 1, cores: 2, threads: 1 }, memory: { guest: '4096Mi' }, firmware: { bootloader: { bios: {} } },
      devices: { disks: [{ name: 'scsi0', disk: { bus: 'scsi' }, bootOrder: 1 }], interfaces: [expect.anything()], autoattachGraphicsDevice: false },
    })
  })
  it('names a disk after its VM', () => {
    expect(dataVolumeName(start(detail()), { key: 'scsi0' })).toBe('intranet-scsi0')
  })
})

describe('what differs from Proxmox', () => {
  it('is nothing much for a plain Linux guest', () => {
    const said = warnings(detail({ nics: [pveNic('net0', { bridge: undefined })] }), start(detail(), { nics: [] }))
    expect(said).toEqual(['ide2: IDE becomes SATA.', 'ide2: not copied (empty CD-ROM drive).'])
  })
  it('says everything for a machine full of it', () => {
    const model = start(windowsServer(), {}, ['lan'])
    model.disks[0].bus = 'virtio'
    const said = warnings(windowsServer(), model).join('\n')
    for (const part of [/i440fx/, /EFI boot entries/, /ide0: IDE becomes SATA/, /sata0: moves from sata to virtio/, /scsi3: not copied \(passes through/, /net0: KubeVirt has no vmxnet3 NIC; it becomes e1000e/, /net0: was on vmbr0 VLAN 20/, /keeps the network settings/, /USB passthrough \(0951:1666\)/, /the host's CPU; here it gets host-model/, /snapshots are not copied/]) expect(said).toMatch(part)
    expect(said).not.toMatch(/net1: was on/)
    expect(said).not.toContain('—')
  })
  it('warns of a BIOS guest without a display, two NICs on the pod network and no CPU model', () => {
    const source = windowsServer()
    const model = start(source, { firmware: 'bios', graphics: false, cpuModel: '' })
    model.nics[1].attach = 'bridge'
    source.config.nics[0].bridge = undefined
    const said = warnings(source, model).join('\n')
    expect(said).toMatch(/Without a display device a BIOS guest does not boot/)
    expect(said).toMatch(/Only one NIC can use the pod network/)
    expect(said).toMatch(/net0: was on a bridge VLAN 20/)
    expect(said).toMatch(/here it gets the cluster default/)
    expect(said).not.toMatch(/EFI boot entries/)
    expect(warnings(source, { ...model, cpuModel: 'host-passthrough' }).join('\n')).not.toMatch(/host's CPU/)
  })
})

describe('what is wrong', () => {
  it('is nothing with what it starts with', () => {
    expect(problems(detail(), start(detail()))).toEqual({ settings: {}, disks: {}, network: {} })
  })
  it('is named at its field', () => {
    const source = detail({ disks: [pveDisk('scsi0', { sizeBytes: undefined })], nics: [pveNic('net0'), pveNic('net1')] })
    const model = start(source, { name: 'Bad Name', namespace: '', sockets: 0, cores: 1.5, memoryMib: 64 })
    model.nics[1].attach = 'bridge'
    const found = problems(source, model)
    expect([Object.keys(found.settings), Object.keys(found.disks), Object.keys(found.network)]).toEqual([['name', 'namespace', 'sockets', 'cores', 'memory'], ['scsi0'], ['net1']])
  })
  it('knows how long a name may be', () => {
    const named = (name: string, namespace: string) => Object.keys(problems(detail(), start(detail(), { name, namespace })).settings)
    expect(named('a'.repeat(50), 'n'.repeat(63))).toEqual([])
    expect(named('a'.repeat(51), 'n'.repeat(64))).toEqual(['name', 'namespace'])
    expect(named('', 'lab')).toEqual(['name'])
  })
})
