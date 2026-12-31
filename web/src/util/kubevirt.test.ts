import { describe, expect, it } from 'vitest'
import * as k from './kubevirt'
import { condition, node, stoppedVm, vm, vmi } from '@/test/fixtures/objects'

describe('vmState', () => {
  it.each([
    ['Running', 'running'],
    ['Stopped', 'stopped'],
    ['Paused', 'paused'],
    ['Starting', 'starting'],
    ['WaitingForVolumeBinding', 'starting'],
    ['Stopping', 'stopping'],
    ['Terminating', 'stopping'],
    ['Migrating', 'migrating'],
    ['Provisioning', 'provisioning'],
    ['CrashLoopBackOff', 'error'],
    ['ErrorUnschedulable', 'error'],
    ['ErrImagePull', 'error'],
    ['ImagePullBackOff', 'error'],
    ['ErrorPvcNotFound', 'error'],
    ['ErrorDataVolumeNotFound', 'error'],
    ['DataVolumeError', 'error'],
    ['SomethingNew', 'unknown'],
  ])('%s is %s', (printableStatus, state) => expect(k.vmState(vm('a', { status: { printableStatus } }))).toBe(state))

  it('believes the instance over the printed status', () => {
    expect(k.vmState(vm('a'), vmi('a', { status: { conditions: [condition('Paused')] } }))).toBe('paused')
    expect(k.vmState(vm('a'), vmi('a', { status: { migrationState: { completed: false } } }))).toBe('migrating')
    expect(k.vmState(vm('a'), vmi('a', { status: { migrationState: { completed: true } } }))).toBe('running')
  })
  it('reads what there is before KubeVirt has written a status', () => {
    const fresh = vm('a')
    delete fresh.status
    expect(k.vmState(fresh)).toBe('stopped')
    expect(k.vmState(fresh, vmi('a'))).toBe('running')
    expect(k.vmState(null, vmi('a'))).toBe('running')
    expect(k.vmState(null, vmi('a', { status: { phase: 'Scheduling' } }))).toBe('starting')
    expect(k.vmState(null)).toBe('stopped')
  })
})

it('an instance that finished is not live', () => {
  expect(k.liveInstance(null)).toBe(false)
  expect(k.liveInstance(vmi('a'))).toBe(true)
  expect(k.liveInstance(vmi('a', { status: { phase: 'Succeeded' } }))).toBe(false)
  const fresh = vmi('a')
  delete fresh.status
  expect(k.liveInstance(fresh)).toBe(true)
})

it('says why a pod cannot be scheduled', () => {
  const stuck = (reason: string, message: string) => vmi('a', { status: { conditions: [condition('PodScheduled', 'False', reason, message)] } })
  expect(k.unschedulableReason(vmi('a'))).toBeNull()
  expect(k.unschedulableReason(vmi('a', { status: { conditions: [condition('PodScheduled')] } }))).toBeNull()
  expect(k.unschedulableReason(stuck('Unschedulable', '0/3 nodes are available'))).toBe('0/3 nodes are available')
  expect(k.unschedulableReason(stuck('Unschedulable', ''))).toBe('Unschedulable')
  expect(k.unschedulableReason(stuck('', ''))).toBe('the pod cannot be scheduled')
})

const affinity = (...terms: Array<Array<{ key: string; operator: string; values?: string[] }>>) => ({
  affinity: { nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: terms.map((matchExpressions) => ({ matchExpressions })) } } },
})
const host = (...values: string[]) => ({ key: 'kubernetes.io/hostname', operator: 'In', values })

describe('affinityHostnames', () => {
  it('is null where the machine may go anywhere', () => {
    expect(k.affinityHostnames({})).toBeNull()
    expect(k.affinityHostnames(affinity([host('heron')], [{ key: 'zone', operator: 'In', values: ['a'] }]))).toBeNull()
    expect(k.affinityHostnames({ affinity: { nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{}] } } } })).toBeNull()
  })
  it('joins terms, and takes what every list within one has', () => {
    expect(k.affinityHostnames(affinity([host('heron')], [host('kestrel', 'heron')]))).toEqual(['heron', 'kestrel'])
    expect(k.affinityHostnames(affinity([host('heron', 'kestrel'), host('kestrel', 'plover')]))).toEqual(['kestrel'])
    expect(k.affinityHostnames(affinity([{ key: 'kubernetes.io/hostname', operator: 'In' }]))).toEqual([])
    expect(k.affinityHostnames(affinity([host('heron'), { key: 'kubernetes.io/hostname', operator: 'In' }]))).toEqual([])
  })
})

describe('schedulingHints', () => {
  const problems = (message: string, spec: object = {}, nodes = [node('heron')]) => k.schedulingHints(message, spec, nodes).map((h) => h.problem)
  it('explains each reason once', () => {
    const all =
      "0/9 nodes are available: 1 Insufficient memory, 1 Insufficient cpu, 1 node(s) didn't match Pod's node affinity/selector, 1 node(s) had untolerated taint {a: b}, 1 node(s) were unschedulable, 1 Insufficient devices.kubevirt.io/kvm, 1 node(s) had volume node affinity conflict."
    const hints = k.schedulingHints(all, {})
    expect(hints).toHaveLength(7)
    for (const hint of hints) expect(hint.remedy).toBeTruthy()
    expect(problems('something else entirely')).toEqual([])
  })
  it('names the memory it asks for', () => {
    expect(problems('Insufficient memory', { domain: { memory: { guest: '64Gi' } } })[0]).toContain('64Gi plus overhead')
    expect(problems('Insufficient memory', { domain: { resources: { requests: { memory: '8Gi' } } } })[0]).toContain('8Gi plus overhead')
    expect(problems('Insufficient memory')[0]).toContain('have the memory it asks for')
  })
  const unmatched = "didn't match Pod's node affinity/selector"
  it('names where it is limited to, and nodes that do not exist', () => {
    expect(problems(unmatched)[0]).toContain('its node selector or affinity rules out those nodes')
    expect(problems(unmatched, { nodeSelector: { 'kubernetes.io/hostname': 'heron' } })[0]).toBe('Some nodes are ruled out by placement: it is pinned to heron.')
    expect(problems(unmatched, { nodeSelector: { 'kubernetes.io/hostname': 'egret' } })[0]).toContain('egret is not in the cluster.')
    expect(problems(unmatched, affinity([host('egret', 'bittern')]))[0]).toContain('limits it to egret, bittern. egret, bittern are not in the cluster.')
    expect(problems(unmatched, { ...affinity([host('egret')]), nodeSelector: { 'kubernetes.io/hostname': 'egret' } })[0]).toContain(' egret is not in the cluster.')
    expect(problems(unmatched, affinity([host('egret')]), [])[0]).not.toContain('not in the cluster')
  })
})

describe('what a machine has', () => {
  it('reads the template of a VM and the spec of an instance', () => {
    expect(k.templateSpec(vm('a')).domain.memory.guest).toBe('4Gi')
    expect(k.templateSpec(vmi('a')).domain.memory.guest).toBe('4Gi')
    expect(k.templateSpec(null)).toEqual({})
    expect(k.templateSpec({ kind: 'VirtualMachine', metadata: { name: 'a' } } as never)).toEqual({})
    expect(k.templateSpec({ kind: 'VirtualMachineInstance', metadata: { name: 'a' } } as never)).toEqual({})
  })
  it('counts vCPUs', () => {
    expect(k.vcpus({ domain: { cpu: { sockets: 2, cores: 4, threads: 2 } } })).toBe(16)
    expect(k.vcpus({ domain: { cpu: { cores: 3 } } })).toBe(3)
    expect(k.vcpus({ domain: { resources: { requests: { cpu: '2500m' } } } })).toBe(3)
    expect(k.vcpus({ domain: { resources: { requests: { cpu: '100m' } } } })).toBe(1)
    expect(k.vcpus({})).toBe(1)
  })
  it('counts vCPUs from what is reserved when only the model is set', () => {
    expect(k.vcpus({ domain: { cpu: { model: 'host-model' }, resources: { requests: { cpu: '4' } } } })).toBe(4)
    expect(k.vcpus({ domain: { cpu: { model: 'host-model' }, resources: { limits: { cpu: '6' }, requests: { cpu: '4' } } } })).toBe(6)
    expect(k.vcpus({ domain: { cpu: { cores: 2, model: 'host-model' }, resources: { requests: { cpu: '4' } } } })).toBe(2)
  })
  it('counts memory', () => {
    expect(k.memoryBytes({ domain: { memory: { guest: '1Gi' } } })).toBe(1024 ** 3)
    expect(k.memoryBytes({ domain: { resources: { requests: { memory: '512Mi' } } } })).toBe(512 * 1024 ** 2)
    expect(k.memoryBytes(undefined)).toBe(0)
  })
  it('lists each address once', () => {
    expect(k.addresses(vmi('a'))).toEqual(['10.42.1.20', '2001:db8:42::20'])
    expect(k.addresses(vmi('a', { status: { interfaces: [{ ipAddress: '10.42.1.20' }, { ipAddress: '10.42.1.20' }, { name: 'down' }] } }))).toEqual(['10.42.1.20'])
    expect(k.addresses(null)).toEqual([])
  })
  it('names its type, preference and run strategy', () => {
    expect(k.instancetypeName(vm('a', { spec: { instancetype: { name: 'u1.medium' } } }))).toBe('u1.medium')
    expect(k.instancetypeName(vm('a'))).toBeNull()
    expect(k.preferenceName(vm('a', { spec: { preference: { name: 'debian' } } }))).toBe('debian')
    expect(k.preferenceName(null)).toBeNull()
    expect(k.runStrategy(stoppedVm('a'))).toBe('Halted')
    const old = (running?: boolean) => ({ metadata: { name: 'a' }, spec: { running } }) as never
    expect(k.runStrategy(old(true))).toBe('Always')
    expect(k.runStrategy(old(false))).toBe('Halted')
    expect(k.runStrategy(old())).toBe('—')
    expect(k.runStrategy(null)).toBe('—')
  })
  it('names its system from whoever knows it', () => {
    expect(k.osName(vm('a'), vmi('a'))).toBe('Debian GNU/Linux 13 (trixie)')
    expect(k.osName(vm('a'), vmi('a', { status: { guestOSInfo: { prettyName: '', name: 'Fedora', version: '44' } } }))).toBe('Fedora 44')
    const guest = vmi('a')
    guest.status.guestOSInfo = { name: 'Plan 9' }
    expect(k.osName(null, guest)).toBe('Plan 9')
    expect(k.osName(vm('a', { metadata: { annotations: { 'name.os.template.kubevirt.io': 'Windows 11' } } }))).toBe('Windows 11')
    expect(k.osName(vm('a', { spec: { preference: { name: 'debian' } } }))).toBe('debian')
    expect(k.osName(null)).toBeNull()
  })
  it('its tags are the labels this app owns', () => {
    expect(k.tags(vm('a', { metadata: { labels: { [`${k.TAG_PREFIX}production`]: '', app: 'web' } } }))).toEqual(['production'])
    expect(k.tags(null)).toEqual([])
  })
})

it('reads a node', () => {
  expect(k.nodeReady(node('heron'))).toBe(true)
  expect(k.nodeReady(null)).toBe(false)
  expect(k.nodeRoles(node('heron', { metadata: { labels: { 'node-role.kubernetes.io/control-plane': 'true' } } }))).toEqual(['control-plane'])
  expect(k.nodeRoles(null)).toEqual([])
  expect(k.schedulableForVms(node('heron'))).toBe(true)
  expect(k.schedulableForVms(undefined)).toBe(false)
})
