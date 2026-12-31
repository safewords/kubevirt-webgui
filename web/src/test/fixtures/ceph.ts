/**
 * An invented Ceph cluster: `ceph.*` as src/extensions/ceph.rs answers it,
 * field for field, `null` where the Rust side has nothing to say.
 *
 * Six OSDs on three machines (birds, as in objects.ts), three copies of
 * everything, and a fourth machine that only runs a monitor and is no
 * Kubernetes node.
 */
import { startTask, type Answer } from '../gateway'
import { merge } from './objects'

export const GiB = 1024 ** 3
export const TiB = 1024 ** 4
export const PiB = 1024 ** 5

type Extra = Record<string, any>

const MACHINES = [
  { host: 'heron', deviceClass: 'ssd', bytes: 2 * TiB },
  { host: 'kestrel', deviceClass: 'ssd', bytes: 2 * TiB },
  { host: 'plover', deviceClass: 'hdd', bytes: 8 * TiB },
]
const DISKS = MACHINES.flatMap((machine, i) => [0, 1].map((n) => ({ ...machine, id: i * 2 + n })))

/** One OSD of `ceph.osds`, from the dashboard. */
export const osd = (id: number, extra: Extra = {}) => {
  const disk = DISKS.find((d) => d.id === id) ?? { ...MACHINES[0], id }
  return merge(
    {
      id,
      host: disk.host,
      up: true,
      in: true,
      state: ['exists', 'up'],
      deviceClass: disk.deviceClass,
      crushWeight: disk.bytes / TiB,
      reweight: 1,
      primaryAffinity: 1,
      usedBytes: disk.bytes * (0.3 + id * 0.02),
      totalBytes: disk.bytes,
      pgs: 60 + id,
      readOps: 12.4,
      writeOps: 31.2,
      readBytes: 1_800_000,
      writeBytes: 5_200_000,
      flags: [],
    },
    extra,
  )
}

/** `ceph.osds`: the dashboard's view, and whether this user may change it. */
export const cephOsds = (extra: Extra = {}) => ({
  available: true,
  manage: true,
  osds: DISKS.map((d) => osd(d.id)),
  flags: ['sortbitwise', 'recovery_deletes', 'purged_snapdirs'],
  hosts: [
    ...MACHINES.map(({ host }, i) => ({ name: host, services: [`mon.${host}`, `osd.${i * 2}`, `osd.${i * 2 + 1}`, ...(i ? [] : [`mgr.${host}`])] })),
    { name: 'dunlin', services: ['mds.dunlin'] },
  ],
  pgStatuses: { 'active+clean': 190, 'active+clean+scrubbing+deep': 3 } as Record<string, number>,
  scrubStatus: 'Active',
  ...extra,
})

/** Three hours of history, one point every half minute, as columns. */
export function cephHistory(latency: Record<string, number> = {}, points = 360) {
  const at = Array.from({ length: points }, (_, i) => i)
  const wave = (base: number, swing: number, every: number) => at.map((i) => base + swing * Math.sin(i / every))
  return {
    intervalSeconds: 30,
    ts: at.map((i) => Date.now() - (points - 1 - i) * 30_000),
    usedBytes: wave(8 * TiB, 40 * GiB, 60),
    totalBytes: at.map(() => 24 * TiB),
    degradedObjects: at.map(() => 0),
    misplacedObjects: at.map(() => 0),
    objectCopies: at.map(() => 1_260_000),
    readOps: wave(80, 30, 14),
    writeOps: wave(190, 60, 11),
    readBytes: wave(11_000_000, 6_000_000, 9),
    writeBytes: wave(31_000_000, 12_000_000, 13),
    recoveryBytes: at.map(() => 0),
    health: at.map(() => 0),
    osdLatencyMs: Object.fromEntries(DISKS.map(({ id }) => [String(id), at.map((i) => (i % 97 === 3 ? null : (latency[id] ?? 2) + (i % 3)))])),
  }
}

/** One OSD of `ceph.status`, from the prometheus module. */
export const promOsd = (id: number, extra: Extra = {}) => {
  const disk = DISKS.find((d) => d.id === id) ?? MACHINES[0]
  return { id: String(id), host: disk.host, deviceClass: disk.deviceClass, up: true, in: true, bytes: null, usedBytes: null, applyLatencyMs: 2, commitLatencyMs: 2, ...extra }
}

export const cephStatus = (extra: Extra = {}) => ({
  health: { status: 'HEALTH_OK', checks: [] as Array<{ name: string; severity: string }> },
  objects: { degraded: 0, misplaced: 0, unfound: 0, copies: 1_260_000, total: 420_000 } as Extra,
  flags: [] as string[],
  recoveryBytesPerSec: 0,
  mons: MACHINES.map(({ host }, i) => ({ name: host, host, address: `192.0.2.${21 + i}`, version: 'ceph version 19.2.3 (invented) squid (stable)', inQuorum: true })),
  osds: DISKS.map((d) => promOsd(d.id)),
  capacity: { totalBytes: 24 * TiB, usedBytes: 8 * TiB } as Extra,
  pools: [
    { id: '1', name: '.mgr', type: 'replicated', storedBytes: 1_200_000, maxAvailBytes: 4 * TiB, percentUsed: 0.0001, objects: 2, pgs: 1 },
    { id: '3', name: 'archive', type: 'replicated', storedBytes: 900 * GiB, maxAvailBytes: 4 * TiB, percentUsed: 18, objects: 230_000, pgs: 64 },
    { id: '2', name: 'vm-disks', type: 'replicated', storedBytes: 1.6 * TiB, maxAvailBytes: 0.6 * TiB, percentUsed: 73, objects: 190_000, pgs: 128 },
  ] as Extra[],
  pgs: { total: 193, states: { active: 193, clean: 193 } as Record<string, number> },
  configured: true,
  source: 'http://192.0.2.21:9283/metrics',
  fetchedAt: new Date().toISOString(),
  history: cephHistory(),
  dashboard: true,
  ...extra,
})

/** The machine plover is off: its OSDs are down, and copies are missing. */
export const degradedStatus = () =>
  cephStatus({
    health: {
      status: 'HEALTH_ERR',
      checks: [
        { name: 'AUTH_INSECURE_SERVICE_KEY_TYPE', severity: 'HEALTH_ERR' },
        { name: 'MON_DOWN', severity: 'HEALTH_WARN' },
        { name: 'OSD_DOWN', severity: 'HEALTH_WARN' },
        { name: 'PG_DEGRADED', severity: 'HEALTH_WARN' },
      ],
    },
    objects: { degraded: 21_420, misplaced: 0, unfound: 0, copies: 1_260_000, total: 420_000 },
    flags: ['noout'],
    recoveryBytesPerSec: 64_000_000,
    mons: cephStatus().mons.map((m) => ({ ...m, inQuorum: m.host !== 'plover' })),
    osds: DISKS.map((d) => promOsd(d.id, d.host === 'plover' ? { up: false, applyLatencyMs: null, commitLatencyMs: null } : d.id === 1 ? { applyLatencyMs: 118, commitLatencyMs: 118 } : {})),
    pgs: { total: 193, states: { active: 193, clean: 128, undersized: 65, degraded: 41 } },
    history: { ...cephHistory({ 1: 110 }), degradedObjects: cephHistory().ts.map((_, i) => (i > 200 ? 21_420 : 0)), recoveryBytes: cephHistory().ts.map(() => 64_000_000) },
  })

export const degradedOsds = (extra: Extra = {}) =>
  cephOsds({
    osds: DISKS.map((d) => osd(d.id, d.host === 'plover' ? { up: false, state: ['exists'], readOps: 0, writeOps: 0, readBytes: 0, writeBytes: 0 } : {})),
    flags: ['noout', 'sortbitwise'],
    pgStatuses: { 'active+clean': 128, 'active+undersized+degraded': 41, 'active+undersized': 24 },
    scrubStatus: 'Inactive',
    ...extra,
  })

/** `ceph.osd.detail`: a healthy SATA disk. */
export const osdDetail = (extra: Extra = {}) =>
  merge(
    {
      metadata: {
        hostname: 'heron',
        devices: 'sda',
        deviceIds: 'sda=ATA_Example_SSD_EX0001',
        deviceClass: 'ssd',
        rotational: '0',
        objectstore: 'bluestore',
        bdevSize: String(2 * TiB),
        bdevType: 'ssd',
        dbDevice: null,
        version: '19.2.3',
        frontAddr: '[v2:192.0.2.21:6802/1,v1:192.0.2.21:6803/1]',
        memoryBytes: 128 * GiB,
        kernel: '6.12.48-amd64',
        distro: 'Debian GNU/Linux 13 (trixie)',
      },
      devices: [{ devid: 'ATA_Example_SSD_EX0001', location: [{ host: 'heron', dev: 'sda' }], daemons: ['osd.0'] }],
      smart: { ATA_Example_SSD_EX0001: smart() },
    },
    extra,
  )

/** One disk of `smart`, as `trim_smart` reduces it. */
export const smart = (extra: Extra = {}) => ({
  model: 'Example SSD 2TB',
  serial: 'EX0001',
  firmware: '1.0',
  passed: true,
  temperatureC: 34,
  powerOnHours: 17_532,
  capacityBytes: 2 * TiB,
  rotationRate: 0,
  percentageUsed: 6,
  reallocatedSectors: 0,
  pendingSectors: 0,
  uncorrectable: 0,
  mediaErrors: null,
  error: null,
  ...extra,
})

/** `CEPH_METRICS_URLS` is not set: nothing is known about Ceph. */
export const notConfigured = { configured: false, dashboard: false }
/** No manager answers: an error, and no figures at all. */
export const unreachable = {
  configured: true,
  dashboard: true,
  error: 'no manager in CEPH_METRICS_URLS answered with cluster figures. http://192.0.2.21:9283/metrics: could not connect: Connection refused (os error 111)',
}

interface CephState {
  status: any
  osds: any
}
const states = new WeakMap<object, CephState>()

/**
 * The `ceph.*` answers around one cluster state. Actions and flags change it,
 * so what a person did shows when the panel next asks.
 *
 *     parameters: { app: { gateway: ceph({ status: degradedStatus, osds: degradedOsds }) } }
 */
export function ceph({ status = cephStatus, osds = cephOsds, detail = osdDetail }: { status?: () => any; osds?: () => any; detail?: () => any } = {}): Record<string, Answer> {
  // Kept by the story's cluster, which is new each time.
  const stateOf = (cluster: object) => {
    if (!states.has(cluster)) states.set(cluster, { status: status(), osds: osds() })
    return states.get(cluster)!
  }
  return {
    'ceph.status': ({ cluster }) => stateOf(cluster).status,
    'ceph.osds': ({ cluster }) => stateOf(cluster).osds,
    'ceph.osd.detail': () => detail(),
    'ceph.osd.action': ({ params, cluster }) => {
      const found = stateOf(cluster).osds.osds.find((o: any) => o.id === params.id)
      if (params.action === 'out' || params.action === 'in') found.in = params.action === 'in'
      if (params.action === 'reweight') found.reweight = params.weight
      return startTask('ceph.osd', { kind: 'CephOSD', name: `osd.${params.id}` }, `${params.action} osd.${params.id}`)
    },
    'ceph.flag': ({ params, cluster }) => {
      const state = stateOf(cluster).osds
      const change = (flags: string[]) => [...flags.filter((f) => f !== params.flag), ...(params.enabled ? [params.flag] : [])]
      if (params.osds?.length) for (const o of state.osds) o.flags = params.osds.includes(o.id) ? change(o.flags) : o.flags
      else state.flags = change(state.flags)
      return startTask('ceph.flag', { kind: 'CephCluster', name: 'ceph' }, `${params.enabled ? 'Set' : 'Clear'} ${params.flag}`)
    },
  }
}

