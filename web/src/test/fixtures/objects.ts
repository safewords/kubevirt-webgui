/**
 * Kubernetes objects as the API server returns them, for an invented cluster.
 *
 * Every name, address and person here is made up: nodes are birds, machines
 * are what they do, addresses are from the ranges set aside for documentation
 * (192.0.2.0/24, 198.51.100.0/24, 2001:db8::/32) and the usual 10.x pod range.
 *
 * Each builder takes what differs from the usual and merges it in:
 *
 *     vm('web-1', { status: { printableStatus: 'Stopped' } })
 */
import type { KObject } from '@/api/types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** A Kubernetes timestamp this long ago. */
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z')

type Extra = Record<string, any>
export function merge(base: any, extra: any): any {
  if (extra === undefined) return base
  if (!base || !extra || typeof base !== 'object' || typeof extra !== 'object' || Array.isArray(base) || Array.isArray(extra)) return extra
  const out = { ...base }
  for (const [key, value] of Object.entries(extra)) out[key] = merge(out[key], value)
  return out
}

let version = 1000
function object(apiVersion: string, kind: string, name: string, namespace: string | undefined, rest: Extra, extra: Extra): KObject {
  return merge(
    {
      apiVersion,
      kind,
      metadata: {
        name,
        ...(namespace ? { namespace } : {}),
        uid: `${kind.toLowerCase()}-${namespace ? `${namespace}-` : ''}${name}`,
        resourceVersion: String(++version),
        creationTimestamp: ago(12 * DAY),
        labels: {},
        annotations: {},
      },
      ...rest,
    },
    extra,
  )
}

export const condition = (type: string, status: 'True' | 'False' | 'Unknown' = 'True', reason = '', message = '', since = 2 * DAY) => ({
  type,
  status,
  reason,
  message,
  lastTransitionTime: ago(since),
})

export const namespace = (name: string, extra: Extra = {}) =>
  object('v1', 'Namespace', name, undefined, { spec: { finalizers: ['kubernetes'] }, status: { phase: 'Active' } }, merge({ metadata: { labels: { 'kubernetes.io/metadata.name': name } } }, extra))

export function node(name: string, extra: Extra = {}) {
  return object(
    'v1',
    'Node',
    name,
    undefined,
    {
      spec: { podCIDR: '10.42.0.0/24' },
      status: {
        capacity: { cpu: '32', memory: '131072Mi', pods: '110', 'ephemeral-storage': '470Gi', 'devices.kubevirt.io/kvm': '1k', 'devices.kubevirt.io/tun': '1k', 'devices.kubevirt.io/vhost-net': '1k' },
        allocatable: { cpu: '32', memory: '129024Mi', pods: '110', 'ephemeral-storage': '450Gi', 'devices.kubevirt.io/kvm': '1k', 'devices.kubevirt.io/tun': '1k', 'devices.kubevirt.io/vhost-net': '1k' },
        addresses: [
          { type: 'InternalIP', address: '192.0.2.11' },
          { type: 'Hostname', address: name },
        ],
        conditions: [
          condition('MemoryPressure', 'False', 'KubeletHasSufficientMemory', 'kubelet has sufficient memory available'),
          condition('DiskPressure', 'False', 'KubeletHasNoDiskPressure', 'kubelet has no disk pressure'),
          condition('PIDPressure', 'False', 'KubeletHasSufficientPID', 'kubelet has sufficient PID available'),
          condition('Ready', 'True', 'KubeletReady', 'kubelet is posting ready status'),
        ],
        nodeInfo: {
          architecture: 'amd64',
          operatingSystem: 'linux',
          osImage: 'Debian GNU/Linux 13 (trixie)',
          kernelVersion: '6.12.48-amd64',
          kubeletVersion: 'v1.36.2',
          containerRuntimeVersion: 'containerd://2.2.1',
        },
      },
    },
    merge(
      {
        metadata: {
          labels: {
            'kubernetes.io/hostname': name,
            'kubernetes.io/arch': 'amd64',
            'kubevirt.io/schedulable': 'true',
            'cpu-vendor.node.kubevirt.io/AMD': 'true',
            'host-model-cpu.node.kubevirt.io/EPYC-Rome': 'true',
            'cpu-model.node.kubevirt.io/EPYC': 'true',
            'cpu-model.node.kubevirt.io/EPYC-Rome': 'true',
            'cpu-feature.node.kubevirt.io/svm': 'true',
          },
        },
      },
      extra,
    ),
  )
}

/** The VMI template of the usual machine: 2 vCPUs, 4 GiB, a disk, cloud-init and the pod network. */
export const machineSpec = (name: string) => ({
  domain: {
    cpu: { sockets: 1, cores: 2, threads: 1, model: 'host-model' },
    memory: { guest: '4Gi' },
    machine: { type: 'q35' },
    devices: {
      disks: [
        { name: 'root', bootOrder: 1, disk: { bus: 'virtio' } },
        { name: 'cloudinit', disk: { bus: 'virtio' } },
      ],
      interfaces: [{ name: 'default', model: 'virtio', macAddress: '02:00:00:00:00:01', masquerade: {} }],
      rng: {},
    },
  },
  networks: [{ name: 'default', pod: {} }],
  volumes: [
    { name: 'root', dataVolume: { name: `${name}-root` } },
    { name: 'cloudinit', cloudInitNoCloud: { userData: `#cloud-config\nhostname: ${name}\nssh_authorized_keys:\n  - ssh-ed25519 AAAAexampleonly ada@example.com\n` } },
  ],
  evictionStrategy: 'LiveMigrate',
  terminationGracePeriodSeconds: 180,
})

export const NAMESPACE = 'virtual-machines'

export function vm(name: string, extra: Extra = {}, ns = NAMESPACE) {
  return object(
    'kubevirt.io/v1',
    'VirtualMachine',
    name,
    ns,
    {
      spec: { runStrategy: 'Always', template: { metadata: { labels: { 'kubevirt.io/domain': name } }, spec: machineSpec(name) } },
      status: { created: true, ready: true, printableStatus: 'Running', runStrategy: 'Always', conditions: [condition('Ready'), condition('LiveMigratable')] },
    },
    extra,
  )
}

export const stoppedVm = (name: string, extra: Extra = {}, ns = NAMESPACE) =>
  vm(name, merge({ spec: { runStrategy: 'Halted' }, status: { created: false, ready: false, printableStatus: 'Stopped', runStrategy: 'Halted', conditions: [condition('Ready', 'False', 'VMINotExists', 'VMI does not exist')] } }, extra), ns)

export function vmi(name: string, extra: Extra = {}, ns = NAMESPACE) {
  return object(
    'kubevirt.io/v1',
    'VirtualMachineInstance',
    name,
    ns,
    {
      spec: machineSpec(name),
      status: {
        phase: 'Running',
        nodeName: 'heron',
        launcherContainerImageVersion: 'quay.io/kubevirt/virt-launcher:v1.9.0',
        migrationMethod: 'LiveMigration',
        machine: { type: 'pc-q35-rhel9.6.0' },
        memory: { guestAtBoot: '4Gi', guestCurrent: '4Gi', guestRequested: '4Gi' },
        guestOSInfo: { id: 'debian', name: 'Debian GNU/Linux', prettyName: 'Debian GNU/Linux 13 (trixie)', version: '13', kernelRelease: '6.12.48-amd64' },
        interfaces: [{ name: 'default', interfaceName: 'eth0', mac: '02:00:00:00:00:01', ipAddress: '10.42.1.20', ipAddresses: ['10.42.1.20', '2001:db8:42::20'], infoSource: 'domain, guest-agent', queueCount: 1 }],
        volumeStatus: [
          { name: 'root', target: 'vda', persistentVolumeClaimInfo: { claimName: `${name}-root`, accessModes: ['ReadWriteMany'], capacity: { storage: '40Gi' }, volumeMode: 'Block' } },
          { name: 'cloudinit', target: 'vdb', size: 1048576 },
        ],
        phaseTransitionTimestamps: [
          { phase: 'Pending', phaseTransitionTimestamp: ago(3 * DAY + 30_000) },
          { phase: 'Running', phaseTransitionTimestamp: ago(3 * DAY) },
        ],
        conditions: [condition('Ready'), condition('LiveMigratable'), condition('StorageLiveMigratable'), condition('AgentConnected')],
      },
    },
    merge({ metadata: { creationTimestamp: ago(3 * DAY), ownerReferences: [{ apiVersion: 'kubevirt.io/v1', kind: 'VirtualMachine', name, uid: `virtualmachine-${ns}-${name}`, controller: true }] } }, extra),
  )
}

export function pvc(name: string, extra: Extra = {}, ns = NAMESPACE) {
  return object(
    'v1',
    'PersistentVolumeClaim',
    name,
    ns,
    {
      spec: { accessModes: ['ReadWriteMany'], resources: { requests: { storage: '40Gi' } }, storageClassName: 'fast', volumeMode: 'Block', volumeName: `pv-${name}` },
      status: { phase: 'Bound', accessModes: ['ReadWriteMany'], capacity: { storage: '40Gi' } },
    },
    merge({ metadata: { ownerReferences: [{ apiVersion: 'cdi.kubevirt.io/v1beta1', kind: 'DataVolume', name, uid: `datavolume-${ns}-${name}`, controller: true }] } }, extra),
  )
}

export function dataVolume(name: string, extra: Extra = {}, ns = NAMESPACE) {
  return object(
    'cdi.kubevirt.io/v1beta1',
    'DataVolume',
    name,
    ns,
    {
      spec: { source: { http: { url: 'https://images.example.com/debian-13-genericcloud-amd64.qcow2' } }, storage: { resources: { requests: { storage: '40Gi' } }, storageClassName: 'fast' } },
      status: { phase: 'Succeeded', progress: '100.0%', claimName: name, conditions: [condition('Bound'), condition('Ready'), condition('Running', 'False', 'Completed', 'Import Complete')] },
    },
    extra,
  )
}

export const storageClass = (name: string, extra: Extra = {}) =>
  object('storage.k8s.io/v1', 'StorageClass', name, undefined, { provisioner: 'rbd.csi.ceph.com', parameters: { pool: 'vm-disks' }, reclaimPolicy: 'Delete', volumeBindingMode: 'Immediate', allowVolumeExpansion: true }, extra)

export function event(name: string, involved: { kind: string; name: string; namespace?: string }, extra: Extra = {}) {
  return object('v1', 'Event', name, involved.namespace ?? NAMESPACE, { type: 'Normal', reason: 'Started', message: 'VirtualMachineInstance started.', count: 1, firstTimestamp: ago(HOUR), lastTimestamp: ago(5 * MINUTE), involvedObject: involved, source: { component: 'virt-handler' } }, extra)
}

export const kubevirt = (extra: Extra = {}) =>
  object(
    'kubevirt.io/v1',
    'KubeVirt',
    'kubevirt',
    'kubevirt',
    {
      spec: { configuration: { developerConfiguration: { featureGates: ['HotplugVolumes', 'Snapshot'] }, migrations: { parallelMigrationsPerCluster: 5, parallelOutboundMigrationsPerNode: 2, bandwidthPerMigration: '0' } } },
      status: { phase: 'Deployed', observedKubeVirtVersion: 'v1.9.0', targetKubeVirtVersion: 'v1.9.0', conditions: [condition('Available', 'True', 'AllComponentsReady', 'All components are ready.')] },
    },
    extra,
  )

/**
 * The usual cluster: three nodes (one in maintenance), and machines that are
 * running, stopped, paused and stuck, with their disks.
 */
export function usualObjects(): KObject[] {
  return [
    ...['default', 'kubevirt', 'cdi', NAMESPACE, 'lab'].map((name) => namespace(name)),
    node('heron', { metadata: { labels: { 'node-role.kubernetes.io/control-plane': 'true' } } }),
    node('kestrel', { status: { addresses: [{ type: 'InternalIP', address: '192.0.2.12' }, { type: 'Hostname', address: 'kestrel' }] } }),
    node('plover', { spec: { unschedulable: true, taints: [{ key: 'node.kubernetes.io/unschedulable', effect: 'NoSchedule' }] }, status: { addresses: [{ type: 'InternalIP', address: '192.0.2.13' }, { type: 'Hostname', address: 'plover' }] } }),
    storageClass('fast', { metadata: { annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } } }),
    storageClass('archive', { parameters: { pool: 'archive' } }),
    kubevirt(),
    vm('web-1', { metadata: { labels: { 'tags.kubevirt-webgui/production': '' }, annotations: { 'kubevirt-webgui/notes': 'Serves the public site.' } } }),
    vmi('web-1'),
    vm('database', { metadata: { labels: { 'tags.kubevirt-webgui/production': '' } } }),
    vmi('database', { status: { nodeName: 'kestrel', interfaces: [{ name: 'default', interfaceName: 'eth0', mac: '02:00:00:00:00:02', ipAddress: '10.42.2.31', ipAddresses: ['10.42.2.31'] }] } }),
    stoppedVm('build-runner'),
    vm('windows-lab', { status: { printableStatus: 'Paused' } }, 'lab'),
    vmi('windows-lab', { status: { nodeName: 'kestrel', conditions: [condition('Ready', 'False', 'PausedByUser'), condition('Paused', 'True', 'PausedByUser', 'VMI was paused by user'), condition('LiveMigratable')] } }, 'lab'),
    vm('gpu-trial', { status: { ready: false, printableStatus: 'ErrorUnschedulable' } }, 'lab'),
    vmi('gpu-trial', { status: { phase: 'Scheduling', nodeName: null, interfaces: [], volumeStatus: [], guestOSInfo: {}, conditions: [condition('PodScheduled', 'False', 'Unschedulable', '0/3 nodes are available: 1 node(s) were unschedulable, 2 Insufficient memory.')] } }, 'lab'),
    ...['web-1-root', 'database-root', 'build-runner-root'].flatMap((name) => [dataVolume(name), pvc(name)]),
    ...['windows-lab-root', 'gpu-trial-root'].flatMap((name) => [dataVolume(name, {}, 'lab'), pvc(name, {}, 'lab')]),
    event('web-1.started', { kind: 'VirtualMachineInstance', name: 'web-1', namespace: NAMESPACE }),
    event('gpu-trial.failed', { kind: 'VirtualMachine', name: 'gpu-trial', namespace: 'lab' }, { type: 'Warning', reason: 'FailedCreate', message: 'Error creating pod: exceeded quota: lab, requested: requests.memory=64Gi, used: 12Gi, limited: 48Gi', count: 4 }),
  ]
}

/** An hour of measurements, one every half minute: `metrics.*` history. */
export const samples = (cpu = 0.6, memory = 2.4 * 1024 ** 3) =>
  Array.from({ length: 120 }, (_, i) => ({ ts: Date.now() - (119 - i) * 30_000, cpu: cpu * (1 + 0.3 * Math.sin(i / 9)), memory: memory * (1 + 0.05 * Math.sin(i / 20)) }))

/** A guest's screen, as `vm.screenshot` returns it: a data URL. */
export const SCREENSHOT = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="400"><rect width="720" height="400"/><text x="16" y="32" fill="#ccc" font-family="monospace" font-size="16">web-1 login:</text></svg>')}`
