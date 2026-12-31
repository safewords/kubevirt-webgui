/** An invented Proxmox VE cluster, as `proxmox.*` describes it. */
import { startTask, type Answer } from '@/test/gateway'
import type { PveConfig, PveDisk, PveNic, PveVmDetail } from '@/plugins/core/proxmox/mapping'

const GIB = 1024 ** 3
export const HOST = 'pve1.example.com'
export const FINGERPRINT = 'SHA256:inventedInventedInventedInventedInventedInv'
export const SESSION = 'a1'.repeat(24)

export const status = { enabled: true, allowedHosts: [HOST, '192.0.2.0/24', '*'] }
export const hostKey = { host: HOST, address: '192.0.2.10', port: 22, algorithm: 'ssh-ed25519', fingerprint: FINGERPRINT }
export const session = { session: SESSION, node: 'pve1', version: 'pve-manager/9.1.2', host: HOST }

export const pveDisk = (key: string, extra: Partial<PveDisk> = {}): PveDisk => ({
  key,
  bus: key.replace(/\d+$/, '') as PveDisk['bus'],
  media: 'disk',
  volid: `local-lvm:vm-107-disk-${key}`,
  storage: 'local-lvm',
  sizeBytes: 32 * GIB,
  format: 'raw',
  discard: true,
  ssd: true,
  iothread: true,
  readonly: false,
  importable: true,
  ...extra,
})
export const pveNic = (key: string, extra: Partial<PveNic> = {}): PveNic => ({ key, model: 'virtio', mac: 'BC:24:11:00:00:01', bridge: 'vmbr0', firewall: true, linkDown: false, ...extra })

export const config = (extra: Partial<PveConfig> = {}): PveConfig => ({
  name: 'intranet',
  tags: ['web', 'Production'],
  ostype: 'l26',
  bios: 'seabios',
  machine: 'q35',
  sockets: 1,
  cores: 2,
  cpuType: 'x86-64-v2-AES',
  memoryMib: 4096,
  onboot: true,
  agent: true,
  bootOrder: ['scsi0', 'net0'],
  smbios: { uuid: '11111111-2222-4333-8444-555555555555' },
  efiDisk: false,
  secureBoot: false,
  tpm: false,
  disks: [pveDisk('scsi0'), pveDisk('ide2', { media: 'cdrom', volid: undefined, storage: undefined, sizeBytes: undefined, format: undefined, importable: false, note: 'empty CD-ROM drive' })],
  nics: [pveNic('net0')],
  usb: [],
  serialConsole: false,
  tablet: true,
  localtime: false,
  template: false,
  hasSnapshots: false,
  cloudInit: false,
  notImported: [],
  digest: 'd1',
  ...extra,
})
export const detail = (extra: Partial<PveConfig> = {}, vmid = 107): PveVmDetail => ({ node: 'pve1', vmid, status: 'stopped', timezone: 'Europe/Lisbon', config: config(extra), raw: {} })

/** Everything Proxmox can have that KubeVirt does otherwise. */
export const windowsServer = (): PveVmDetail => ({
  ...detail({
    name: 'Accounts Server',
    description: 'Files and printers.',
    ostype: 'win11',
    bios: 'ovmf',
    machine: 'i440fx',
    cpuType: 'host',
    cpuFlags: '+aes',
    efiDisk: true,
    secureBoot: true,
    tpm: true,
    localtime: true,
    vga: 'qxl',
    hasSnapshots: true,
    bootOrder: ['sata0', 'ide0', 'net0'],
    smbios: { uuid: '66666666-7777-4888-9999-000000000000', serial: 'SN-1' },
    disks: [
      pveDisk('sata0', { serial: 'root-1' }),
      pveDisk('ide0', { sizeBytes: 100 * GIB, serial: 'not a serial!' }),
      pveDisk('ide2', { media: 'cdrom', volid: 'local:iso/installer.iso', sizeBytes: 5 * GIB, note: 'ISO image' }),
      pveDisk('scsi3', { volid: '/dev/disk/by-id/example', storage: undefined, sizeBytes: undefined, importable: false, note: 'passes through the host device /dev/disk/by-id/example, which cannot be copied' }),
    ],
    nics: [pveNic('net0', { model: 'vmxnet3', vlan: 20 }), pveNic('net1', { mac: 'BC:24:11:00:00:02', bridge: 'vmbr1' }), pveNic('net2', { model: 'i82551', mac: undefined, bridge: undefined })],
    usb: [{ key: 'usb0', host: '0951:1666' }],
    notImported: ['hostpci0: PCI passthrough'],
    digest: 'd2',
  }, 210),
  node: 'pve2',
  raw: { rng0: 'source=/dev/urandom' },
})

const listed = (vmid: number, name: string | null, extra: object = {}) => ({ vmid, name, node: 'pve1', status: 'stopped', template: false, cpus: 2, memoryBytes: 4 * GIB, diskBytes: 32 * GIB, tags: [] as string[], lock: null as string | null, ...extra })
export const vms = () => ({
  node: 'pve1',
  vms: [
    listed(210, 'Accounts Server', { node: 'pve2', cpus: 8, memoryBytes: 16 * GIB, diskBytes: 132 * GIB, tags: ['windows'] }),
    listed(107, 'intranet', { tags: ['web', 'production'] }),
    listed(108, 'mail', { status: 'running' }),
    listed(109, 'backup-target', { lock: 'backup' }),
    listed(110, null, { node: 'pve3', status: 'unknown', cpus: null, memoryBytes: null, diskBytes: null }),
    listed(900, 'debian-template', { template: true }),
  ],
  nodes: [
    { name: 'pve1', ip: '192.0.2.10', online: true, local: true },
    { name: 'pve2', ip: '192.0.2.11', online: true, local: false },
    { name: 'pve3', ip: '192.0.2.12', online: false, local: false },
  ],
})

/** Every `proxmox.*` answer, for the gateway of a story or test. */
export const proxmox: Record<string, Answer> = {
  'proxmox.status': () => status,
  'proxmox.hostKey': ({ params }) => ({ ...hostKey, host: params.host, port: params.port }),
  'proxmox.connect': () => ({ ...session }),
  'proxmox.vms': vms,
  'proxmox.vm': ({ params }) => (params.vmid === 210 ? windowsServer() : detail({}, params.vmid)),
  'proxmox.import': ({ params }) => startTask('proxmox.import', { kind: 'vm', namespace: params.vm.metadata.namespace, name: params.vm.metadata.name }, `Import ${params.vm.metadata.name} from Proxmox`),
  'proxmox.disconnect': () => ({ ok: true }),
}
