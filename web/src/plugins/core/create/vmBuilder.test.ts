import { describe, expect, it } from 'vitest'
import { loadAll } from 'js-yaml'
import { PLATFORM, buildVm, cloudInitUserData, defaultModel, diskLabel, toYaml, type DiskModel, type VmModel } from './vmBuilder'

const disk = (extra: Partial<DiskModel> = {}): DiskModel => ({ size: 20, storageClass: null, bus: 'virtio', cache: '', accessMode: null, volumeMode: null, ...extra })
const model = (extra: Partial<VmModel> = {}): VmModel => ({ ...defaultModel('virtual-machines'), name: 'web-9', disks: [], ...extra })
const build = (extra: Partial<VmModel> = {}) => {
  const { vm, extraObjects } = buildVm(model(extra))
  const spec = vm.spec!.template.spec
  return { vm, extraObjects, spec, domain: spec.domain, disks: spec.domain.devices.disks as any[], templates: (vm.spec!.dataVolumeTemplates ?? []) as any[] }
}
/** What cloud-init reads. */
const parsed = (extra: Partial<VmModel>) => loadAll(cloudInitUserData(model(extra)))[0] as Record<string, any>

describe('names', () => {
  it('name the machine, its disks and its secret after the VM', () => {
    const { vm, extraObjects, templates, spec } = build({ source: 'blank', disks: [disk(), disk(), disk()], ciPassword: 'x' })
    expect(vm.metadata).toMatchObject({ name: 'web-9', namespace: 'virtual-machines' })
    expect(templates.map((t) => t.metadata.name)).toEqual(['web-9-rootdisk', 'web-9-disk1', 'web-9-disk2'])
    expect(extraObjects[0].metadata.name).toBe('web-9-cloudinit')
    expect(spec.volumes.map((v: any) => v.name)).toEqual(['rootdisk', 'disk1', 'disk2', 'cloudinitdisk'])
  })

  it.each(['container', 'url', 'clone', 'iso', 'blank'] as const)('never use a disk or volume name twice (%s)', (source) => {
    const { disks, spec, templates } = build({
      source,
      url: 'https://images.example.com/debian.qcow2',
      clone: { kind: 'pvc', namespace: 'lab', name: 'base', sizeGib: 10 },
      iso: { namespace: 'lab', name: 'installer', sizeGib: 1 },
      disks: [disk(), disk(), disk()],
      ciPassword: 'x',
    })
    const names = disks.map((d) => d.name)
    expect(new Set(names).size).toBe(names.length)
    expect(spec.volumes.map((v: any) => v.name)).toEqual(names)
    expect(new Set(templates.map((t) => t.metadata.name)).size).toBe(templates.length)
  })

  it('puts tags on the VM and on what it runs, and the description on the VM', () => {
    const { vm } = build({ tags: ['web', 'web', 'production'], description: 'Serves "the site".\nTwo lines.' })
    expect(vm.metadata.labels).toEqual({ 'tags.kubevirt-webgui/web': 'true', 'tags.kubevirt-webgui/production': 'true' })
    expect(vm.spec!.template.metadata.labels).toEqual({ 'kubevirt.io/vm': 'web-9', ...vm.metadata.labels })
    expect(vm.metadata.annotations).toEqual({ 'kubevirt-webgui/description': 'Serves "the site".\nTwo lines.' })
  })
})

describe('architecture', () => {
  it('is named for an arm64 machine, whose CD/DVD drive is on SCSI', () => {
    const { spec, domain, disks } = build({ ...PLATFORM.arm64, source: 'iso', iso: { namespace: 'lab', name: 'installer', sizeGib: 1 } })
    expect(spec.architecture).toBe('arm64')
    expect(domain).toMatchObject({ machine: { type: 'virt' }, cpu: { model: 'host-passthrough' }, firmware: { bootloader: { efi: { secureBoot: false } } } })
    expect(disks[0]).toEqual({ name: 'cdrom', cdrom: { bus: 'scsi', readonly: true }, bootOrder: 1 })
  })

  it('keeps Windows off SATA there', () => {
    const { disks } = build({ ...PLATFORM.arm64, osType: 'windows', source: 'container' })
    expect(disks.map((d) => d.disk.bus)).toEqual(['scsi', 'scsi'])
  })

  it('is left to KubeVirt for any other', () => {
    expect(build().spec).not.toHaveProperty('architecture')
  })
})

describe('units', () => {
  it('writes whole GiB as Gi, and a fraction as MiB rounded up', () => {
    const { templates } = build({ source: 'blank', disks: [disk({ size: 40 }), disk({ size: 1.5 }), disk({ size: 0.0001 })] })
    expect(templates.map((t) => t.spec.storage.resources.requests.storage)).toEqual(['40Gi', '1536Mi', '1Mi'])
  })

  it('writes memory in MiB, with a smaller request when asked', () => {
    expect(build({ memoryMib: 4096 }).domain).toMatchObject({ memory: { guest: '4096Mi' } })
    expect(build({ memoryMib: 4096 }).domain.resources).toBeUndefined()
    expect(build({ memoryMib: 4096, memoryRequestMib: 1024 }).domain.resources).toEqual({ requests: { memory: '1024Mi' } })
  })

  it('says a disk the way a person does', () => {
    expect(diskLabel(disk({ size: 8 }))).toBe('8Gi on default storage (virtio)')
    expect(diskLabel(disk({ size: 8.5, storageClass: 'fast', bus: 'scsi' }))).toBe('8704Mi on fast (scsi)')
  })
})

describe('boot sources and boot order', () => {
  const order = (disks: any[]) => disks.filter((d) => d.bootOrder).map((d) => [d.name, d.bootOrder])

  it('container: boots the image, and disks added to it hold data only', () => {
    const { disks, spec, templates } = build({ containerImage: 'docker://quay.io/containerdisks/debian:12', disks: [disk()], cloudInit: false })
    expect(order(disks)).toEqual([['rootdisk', 1]])
    expect(spec.volumes[0]).toEqual({ name: 'rootdisk', containerDisk: { image: 'quay.io/containerdisks/debian:12' } })
    expect(templates).toHaveLength(1)
    expect(templates[0]).toMatchObject({ metadata: { name: 'web-9-disk0' }, spec: { source: { blank: {} } } })
  })

  it('url: imports into the root disk only', () => {
    const { disks, templates } = build({ source: 'url', url: ' https://images.example.com/debian.qcow2 ', disks: [disk(), disk()] })
    expect(order(disks)).toEqual([['rootdisk', 1]])
    expect(templates.map((t) => t.spec.source)).toEqual([{ http: { url: 'https://images.example.com/debian.qcow2' } }, { blank: {} }])
  })

  it('clone: from a claim, or from a golden image', () => {
    const from = (kind: 'pvc' | 'datasource') => build({ source: 'clone', clone: { kind, namespace: 'lab', name: 'base', sizeGib: 10 }, disks: [disk()] }).templates[0].spec
    expect(from('pvc').source).toEqual({ pvc: { namespace: 'lab', name: 'base' } })
    expect(from('datasource')).toMatchObject({ sourceRef: { kind: 'DataSource', namespace: 'lab', name: 'base' } })
    expect(from('datasource').source).toBeUndefined()
  })

  it('leaves out a root disk whose source is not chosen yet', () => {
    expect(build({ source: 'clone', clone: null, disks: [disk()], cloudInit: false }).disks).toEqual([])
    expect(build({ source: 'iso', iso: null, disks: [disk()] }).disks.map((d) => d.name)).toEqual(['rootdisk'])
  })

  it('iso: the installer first, then the disk it installs onto', () => {
    const { disks, templates } = build({ source: 'iso', iso: { namespace: 'images', name: 'installer', sizeGib: 0 }, disks: [disk({ storageClass: 'fast' })] })
    expect(order(disks)).toEqual([['cdrom', 1], ['rootdisk', 2]])
    expect(disks[0].cdrom).toEqual({ bus: 'sata', readonly: true })
    expect(templates[0]).toEqual({
      metadata: { name: 'web-9-cdrom' },
      spec: { source: { pvc: { namespace: 'images', name: 'installer' } }, storage: { resources: { requests: { storage: '1Gi' } }, storageClassName: 'fast' } },
    })
    // The same without a disk to install onto.
    expect(build({ source: 'iso', iso: { namespace: 'images', name: 'installer', sizeGib: 2 } }).templates).toHaveLength(1)
  })

  it('blank: the network first, then the disk', () => {
    const { disks, domain } = build({ source: 'blank', disks: [disk()] })
    expect(domain.devices.interfaces[0].bootOrder).toBe(1)
    expect(order(disks)).toEqual([['rootdisk', 2]])
  })

  it('blank: boots from the secondary network when that is the only one', () => {
    const { disks, domain } = build({ source: 'blank', network: 'none', networkAttachment: 'lan', disks: [disk()] })
    expect(domain.devices.interfaces).toEqual([{ name: 'secondary', bridge: {}, model: 'virtio', bootOrder: 1 }])
    expect(order(disks)).toEqual([['rootdisk', 2]])
  })

  it('blank without any network: the disk is all there is', () => {
    expect(order(build({ source: 'blank', network: 'none', disks: [disk()] }).disks)).toEqual([['rootdisk', 1]])
  })

  it('gives a disk the options chosen for it', () => {
    const { disks, templates } = build({ source: 'blank', disks: [disk({ bus: 'scsi', cache: 'none', accessMode: 'ReadWriteMany', volumeMode: 'Block' })] })
    expect(disks[0]).toMatchObject({ disk: { bus: 'scsi' }, cache: 'none' })
    expect(templates[0].spec.storage).toMatchObject({ accessModes: ['ReadWriteMany'], volumeMode: 'Block' })
  })
})

describe('cloud-init', () => {
  const nasty = `p@ss: "w\\ord" #1 'x' {y} [z] %& | > \t é 日本 🙂`

  it('keeps every special character of what was typed', () => {
    const doc = parsed({ ciUser: 'ada: #1', ciPassword: nasty, ciHostname: 'web-9.example.com', ciSshKeys: ` ssh-ed25519 AAAA ada's "key": #1 \n\n ssh-rsa BBBB grace@example.com `, ciPackages: 'htop, tmux  "odd"' })
    expect(doc).toMatchObject({
      user: 'ada: #1',
      password: nasty,
      chpasswd: { expire: false },
      ssh_pwauth: true,
      hostname: 'web-9',
      fqdn: 'web-9.example.com',
      ssh_authorized_keys: [`ssh-ed25519 AAAA ada's "key": #1`, 'ssh-rsa BBBB grace@example.com'],
      packages: ['htop', 'tmux', '"odd"', 'qemu-guest-agent'],
    })
  })

  it.each(['yes', 'null', '12', '0755', '~', '- a', '!!binary x', '*x', '&x'])('reads %s back as text', (text) => {
    expect(parsed({ ciUser: text, ciPassword: text })).toMatchObject({ user: text, password: text })
  })

  it('escapes what YAML refuses or reads as a new line', () => {
    const password = 'a\u2028b\u2029c\x85d\x7fe\ufefff'
    const text = cloudInitUserData(model({ ciPassword: password }))
    expect(text).toContain('password: "a\\u2028b\\u2029c\\u0085d\\u007fe\\ufefff"')
    expect(parsed({ ciPassword: password }).password).toBe(password)
  })

  it('says only what was filled in', () => {
    expect(cloudInitUserData(model({ ciUser: '', ciGuestAgent: false }))).toBe('#cloud-config\n')
    expect(parsed({ ciUser: '' })).toEqual({ package_update: true, packages: ['qemu-guest-agent'], runcmd: [['systemctl', 'enable', '--now', 'qemu-guest-agent']] })
  })

  it('names the guest agent once', () => {
    expect(parsed({ ciPackages: 'qemu-guest-agent' }).packages).toEqual(['qemu-guest-agent'])
  })

  it('keeps a password or custom data in a Secret, out of the VM', () => {
    for (const extra of [{ ciPassword: 'hunter-example' }, { ciRaw: true, ciUserData: '#cloud-config\npassword: hunter-example\n' }]) {
      const { vm, extraObjects, spec } = build(extra)
      expect(JSON.stringify(vm)).not.toContain('hunter-example')
      expect(extraObjects[0]).toMatchObject({ kind: 'Secret', type: 'Opaque', metadata: { namespace: 'virtual-machines', labels: { 'kubevirt.io/vm': 'web-9' } } })
      expect((extraObjects[0] as any).stringData.userdata).toContain('hunter-example')
      expect(spec.volumes.at(-1)).toEqual({ name: 'cloudinitdisk', cloudInitNoCloud: { secretRef: { name: 'web-9-cloudinit' } } })
    }
  })

  it('is inline without a secret, and absent when switched off or installing from an ISO', () => {
    expect(build().spec.volumes.at(-1).cloudInitNoCloud.userData).toMatch(/^#cloud-config\n/)
    expect(build({ cloudInit: false }).spec.volumes).toHaveLength(1)
    expect(build({ source: 'iso', iso: { namespace: 'images', name: 'installer', sizeGib: 1 } }).extraObjects).toEqual([])
    expect(build({ source: 'iso' }).spec.volumes).toEqual([])
  })
})

describe('hardware', () => {
  it('a Linux guest: BIOS, screen, tablet, NAT', () => {
    const { domain, spec, vm } = build()
    expect(domain).toMatchObject({ machine: { type: 'q35' }, cpu: { sockets: 1, cores: 2, threads: 1, model: 'host-model' }, devices: { inputs: [{ type: 'tablet' }], rng: {} } })
    expect(domain.firmware).toBeUndefined()
    expect(domain.devices.autoattachGraphicsDevice).toBeUndefined()
    expect(domain.devices.interfaces).toEqual([{ name: 'default', model: 'virtio', masquerade: {} }])
    expect(spec.networks).toEqual([{ name: 'default', pod: {} }])
    expect(spec.terminationGracePeriodSeconds).toBe(180)
    expect(vm.spec!.runStrategy).toBe('Always')
  })

  it('a Windows guest: SATA, Hyper-V, Secure Boot and a TPM', () => {
    const { domain, disks, spec } = build({ osType: 'windows', firmware: 'uefi', secureBoot: true, tpm: true })
    expect(domain.firmware).toEqual({ bootloader: { efi: { secureBoot: true } } })
    expect(domain.features).toMatchObject({ smm: { enabled: true }, hyperv: { spinlocks: { spinlocks: 8191 } } })
    expect(domain.clock.timer.hpet).toEqual({ present: false })
    expect(domain.devices.tpm).toEqual({})
    expect(disks.map((d) => d.disk.bus)).toEqual(['sata', 'sata'])
    expect(spec.terminationGracePeriodSeconds).toBe(3600)
    expect(build({ osType: 'windows' }).domain.features.smm).toBeUndefined()
  })

  it('UEFI without Secure Boot does not ask for SMM', () => {
    const { domain } = build({ firmware: 'uefi' })
    expect(domain.firmware).toEqual({ bootloader: { efi: { secureBoot: false } } })
    expect(domain.features).toBeUndefined()
  })

  it('leaves out what is switched off', () => {
    const { domain, spec, vm } = build({ graphics: false, tablet: false, network: 'none', start: false, machine: '', cpuModel: '' })
    expect(domain.devices).toMatchObject({ autoattachGraphicsDevice: false, autoattachPodInterface: false, interfaces: [] })
    expect(domain.devices.inputs).toBeUndefined()
    expect(domain.machine.type).toBe('q35')
    expect(domain.cpu.model).toBeUndefined()
    expect(spec.networks).toEqual([])
    expect(vm.spec!.runStrategy).toBe('Halted')
  })

  it('joins a second network, with the MAC address on the first', () => {
    const { domain, spec } = build({ network: 'bridge', mac: '02:00:00:aa:bb:cc', networkAttachment: 'lan', nicModel: 'e1000e' })
    expect(domain.devices.interfaces).toEqual([
      { name: 'default', model: 'e1000e', bridge: {}, macAddress: '02:00:00:aa:bb:cc' },
      { name: 'secondary', bridge: {}, model: 'e1000e' },
    ])
    expect(spec.networks[1]).toEqual({ name: 'secondary', multus: { networkName: 'lan' } })
  })

  it('leaves CPU and memory to an instance type', () => {
    const { vm, domain } = build({ useInstancetype: true, instancetype: 'u1.small', preference: 'debian' })
    expect(domain.cpu).toBeUndefined()
    expect(domain.memory).toBeUndefined()
    expect(vm.spec).toMatchObject({ instancetype: { kind: 'VirtualMachineClusterInstancetype', name: 'u1.small' }, preference: { kind: 'VirtualMachineClusterPreference', name: 'debian' } })
    expect(build({ useInstancetype: true }).vm.spec!.instancetype).toBeUndefined()
  })
})

it('writes the YAML in the order it is created: the Secret, then the VM', () => {
  const documents = loadAll(toYaml(buildVm(model({ ciPassword: 'x' })))) as any[]
  expect(documents.map((d) => d.kind)).toEqual(['Secret', 'VirtualMachine'])
})
