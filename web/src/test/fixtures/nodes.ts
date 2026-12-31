/** What nodes run and report, and what cordoning and draining do to the cluster (src/extensions/nodes.rs). */
import type { KObject } from '@/api/types'
import { startTask, type Answer } from '../gateway'
import { DAY, HOUR, MINUTE, NAMESPACE, ago, event, merge } from './objects'

type Extra = Record<string, any>
const NODES = { apiVersion: 'v1', resource: 'nodes' }

export function pod(name: string, extra: Extra = {}, namespace = NAMESPACE): KObject {
  return merge(
    {
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name, namespace, uid: `pod-${namespace}-${name}`, resourceVersion: '3000', creationTimestamp: ago(9 * DAY), labels: {}, annotations: {} },
      spec: { nodeName: 'heron', containers: [{ name: 'main', image: 'registry.example.com/main:1.0' }] },
      status: { phase: 'Running', podIP: '10.42.1.40', containerStatuses: [{ name: 'main', ready: true, restartCount: 0, state: { running: { startedAt: ago(9 * DAY) } } }] },
    },
    extra,
  )
}

/** The pod KubeVirt runs a machine in. */
export const launcherPod = (vm: string, extra: Extra = {}, namespace = NAMESPACE) =>
  pod(
    `virt-launcher-${vm}-x7k2p`,
    merge(
      {
        metadata: { creationTimestamp: ago(3 * DAY), labels: { 'kubevirt.io': 'virt-launcher', 'kubevirt.io/domain': vm, 'vm.kubevirt.io/name': vm }, ownerReferences: [{ apiVersion: 'kubevirt.io/v1', kind: 'VirtualMachineInstance', name: vm, uid: `virtualmachineinstance-${namespace}-${vm}`, controller: true }] },
        spec: { containers: [{ name: 'compute', image: 'quay.io/kubevirt/virt-launcher:v1.9.0' }] },
        status: { podIP: '10.42.1.20', containerStatuses: [{ name: 'compute', ready: true, restartCount: 0, state: { running: { startedAt: ago(3 * DAY) } } }] },
      },
      extra,
    ),
    namespace,
  )

const waiting = (reason: string, restartCount = 0) => [{ name: 'main', ready: false, restartCount, state: { waiting: { reason } } }]

/** Pods in every state, on `heron`. */
export const nodePods = () => [
  launcherPod('web-1'),
  pod('virt-handler-4c9xz', { metadata: { ownerReferences: [{ kind: 'DaemonSet', name: 'virt-handler' }] } }, 'kubevirt'),
  pod('importer-9dk2v', { status: { phase: 'Pending', podIP: null, containerStatuses: waiting('ImagePullBackOff') } }, 'cdi'),
  pod('metrics-7bd', { status: { containerStatuses: waiting('CrashLoopBackOff', 14) } }, 'default'),
  pod('old-job', { status: { phase: 'Succeeded', containerStatuses: [{ name: 'main', ready: false, restartCount: 0, state: { terminated: { reason: 'Completed' } } }] } }, 'default'),
  pod('starting', { status: { phase: 'Pending', podIP: null, containerStatuses: null } }, 'default'),
  pod('leaving', { metadata: { deletionTimestamp: ago(MINUTE) } }, 'default'),
]

/** The labels KubeVirt's node-labeller writes, beside those every node has. */
export const labellerLabels = {
  'machine-type.node.kubevirt.io/q35': 'true',
  'machine-type.node.kubevirt.io/pc-q35-rhel9.6.0': 'true',
  'cpu-model-migration.node.kubevirt.io/EPYC-Rome': 'true',
  'cpu-timer.node.kubevirt.io/tsc-frequency': '2794748000',
  'cpu-timer.node.kubevirt.io/tsc-scalable': 'true',
  'hyperv.node.kubevirt.io/vpindex': 'true',
  'kubevirt.io/cpumanager': 'false',
}

/** The kubelet stopped answering a while ago: what `node('…', silent)` turns into. */
export const silent = {
  status: {
    conditions: ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'Ready'].map((type) => ({ type, status: 'Unknown', reason: 'NodeStatusUnknown', message: 'Kubelet stopped posting node status.', lastTransitionTime: ago(20 * MINUTE) })),
  },
}

/** A node's own events, in the ways the kubelet and the node controller write them. */
export const nodeEvents = () => [
  event('heron.rebooted', { kind: 'Node', name: 'heron' }, { metadata: { namespace: 'default' }, type: 'Warning', reason: 'Rebooted', message: 'Node heron has been rebooted, boot id: 3f0c', source: { component: 'kubelet', host: 'heron' } }),
  event('pulled', { kind: 'Pod', name: 'metrics-7bd', namespace: 'default' }, { reason: 'BackOff', type: 'Warning', message: 'Back-off restarting failed container', source: { component: 'kubelet', host: 'heron' }, count: 14 }),
  event('series', { kind: 'Pod', name: 'importer-9dk2v', namespace: 'cdi' }, { reason: 'Failed', type: 'Warning', message: 'Error: ImagePullBackOff', source: null, count: null, firstTimestamp: null, lastTimestamp: null, reportingInstance: 'heron', eventTime: ago(2 * HOUR), series: { count: 31, lastObservedTime: ago(MINUTE) } }),
  event('elsewhere', { kind: 'Node', name: 'kestrel' }, { metadata: { namespace: 'default' }, reason: 'NodeReady', message: 'Node kestrel status is now: NodeReady', source: { component: 'kubelet', host: 'kestrel' } }),
]

const cordon =
  (unschedulable: boolean): Answer =>
  ({ params: { name }, cluster }) => {
    cluster.change({ ...NODES, name }, { spec: { unschedulable } })
    return startTask(unschedulable ? 'node.cordon' : 'node.uncordon', { kind: 'Node', name }, `${unschedulable ? 'Cordon' : 'Uncordon'} ${name}`)
  }

export const nodeGateway: Record<string, Answer> = {
  'node.cordon': cordon(true),
  'node.uncordon': cordon(false),
  'node.drain': ({ params: { name }, cluster }) => {
    cluster.change({ ...NODES, name }, { spec: { unschedulable: true } })
    return startTask('node.drain', { kind: 'Node', name }, `Drain ${name}`)
  },
}

/** `resource.logs`: the pod's log as one string, each line with its time. */
export const podLogs: Answer = () => ['Starting up', 'Listening on 0.0.0.0:8080', 'Ready'].map((line, i) => `${ago((3 - i) * 1000)} ${line}\n`).join('')
