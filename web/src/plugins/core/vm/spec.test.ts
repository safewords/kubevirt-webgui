import { describe, expect, it } from 'vitest'
import { cdromBus, copy, diskBus, diskType, interfaceBinding, joinedName, networkLabel, nextName, validCpu, validName, validSize, validWhole, volumeInfo } from './spec'

describe('volumeInfo', () => {
  it.each([
    [undefined, { type: 'missing', label: 'no volume' }],
    [{ dataVolume: { name: 'web-1-root' } }, { type: 'dataVolume', label: 'DataVolume', claim: 'web-1-root', dataVolume: true }],
    [{ persistentVolumeClaim: { claimName: 'data' } }, { type: 'persistentVolumeClaim', label: 'PVC', claim: 'data' }],
    [{ containerDisk: { image: 'registry.example.com/tiny' } }, { type: 'containerDisk', label: 'Container disk', detail: 'registry.example.com/tiny' }],
    [{ cloudInitNoCloud: {} }, { type: 'cloudInitNoCloud', label: 'Cloud-init (NoCloud)' }],
    [{ cloudInitConfigDrive: {} }, { type: 'cloudInitConfigDrive', label: 'Cloud-init (ConfigDrive)' }],
    [{ emptyDisk: { capacity: '2Gi' } }, { type: 'emptyDisk', label: 'Empty disk (ephemeral)', detail: '2Gi' }],
    [{ ephemeral: { persistentVolumeClaim: { claimName: 'golden' } } }, { type: 'ephemeral', label: 'Ephemeral PVC', claim: 'golden' }],
    [{ hostDisk: { path: '/disks/a.img' } }, { type: 'hostDisk', label: 'Host disk', detail: '/disks/a.img' }],
    [{ configMap: { name: 'settings' } }, { type: 'configMap', label: 'ConfigMap', detail: 'settings' }],
    [{ secret: { secretName: 'keys' } }, { type: 'secret', label: 'Secret', detail: 'keys' }],
    [{ serviceAccount: { serviceAccountName: 'robot' } }, { type: 'serviceAccount', label: 'ServiceAccount', detail: 'robot' }],
    [{ sysprep: {} }, { type: 'sysprep', label: 'Sysprep' }],
    [{ downwardMetrics: {} }, { type: 'downwardMetrics', label: 'Downward metrics' }],
    [{ memoryDump: { claimName: 'dump' } }, { type: 'memoryDump', label: 'Memory dump', claim: 'dump' }],
    [{ name: 'x', somethingNew: {} }, { type: 'somethingNew', label: 'somethingNew' }],
    [{ name: 'x' }, { type: 'unknown', label: 'unknown' }],
  ])('%o', (volume, info) => expect(volumeInfo(volume)).toEqual(info))
})

it('knows a disk by its kind, and the bus each kind gets when none is set', () => {
  expect([{ cdrom: {} }, { lun: {} }, { disk: { bus: 'scsi' } }, undefined].map((d) => [diskType(d), diskBus(d)])).toEqual([
    ['cdrom', 'sata'],
    ['lun', 'virtio'],
    ['disk', 'scsi'],
    ['disk', 'virtio'],
  ])
})

it('puts a new CD/DVD drive where the machine has a bus for it', () => {
  expect([{ architecture: 'arm64' }, { architecture: 'amd64' }, undefined].map(cdromBus)).toEqual(['scsi', 'sata', 'sata'])
})

it('names how an interface is bound, and what it joins', () => {
  expect([{ sriov: {} }, { binding: { name: 'passt' } }, {}, undefined].map(interfaceBinding)).toEqual(['sriov', 'plugin: passt', 'default', 'default'])
  expect([undefined, { pod: {} }, { multus: { networkName: 'lab/vlan-20' } }, { multus: { networkName: 'vlan-20', default: true } }, { name: 'a', other: {} }, { name: 'a' }].map(networkLabel)).toEqual([
    'no network',
    'pod network',
    'Multus lab/vlan-20',
    'Multus vlan-20 (default)',
    'other',
    'unknown',
  ])
})

it('picks the first free number', () => {
  expect(nextName('disk', [])).toBe('disk0')
  expect(nextName('disk', ['disk0', 'root', 'disk2'])).toBe('disk1')
})

it('says what is wrong with a name', () => {
  expect(validName('web-1')).toBeNull()
  expect(validName('')).toBe('A name is required')
  for (const bad of ['Web', 'web_1', '-web', 'web-', 'w'.repeat(64)]) expect(validName(bad)).toMatch(/^Lowercase letters/)
})

it('copies without sharing', () => {
  const disks = [{ name: 'root' }]
  expect(copy(disks)).toEqual(disks)
  expect(copy(disks)[0]).not.toBe(disks[0])
  expect(copy(undefined)).toBeUndefined()
})

it('takes the sizes Kubernetes takes', () => {
  for (const good of ['20Gi', '512Mi', '1.5Gi', '20G', ' 4Gi ']) expect(validSize(good)).toBeNull()
  for (const bad of ['', '20GB', '20 Gi', 'big', '20K']) expect(validSize(bad)).toMatch(/2Gi or 512Mi/)
})

it('asks for a unit rather than taking a bare number for bytes', () => {
  expect(validSize('4')).toBe('That is 4 bytes. Add a unit, e.g. 4Gi')
  expect(validSize('2147483648')).toBeNull()
  for (const nothing of ['0', '0Gi', '10Ki']) expect(validSize(nothing)).toBe('Too small')
})

it('takes a part of a CPU, and refuses none or a size', () => {
  for (const good of ['2', '0.5', '500m', ' 1 ']) expect(validCpu(good)).toBeNull()
  for (const bad of ['', '0', '2Gi', 'half']) expect(validCpu(bad)).toBe('Use a number of CPUs, e.g. 2 or 500m')
})

it('takes a whole number within its bounds', () => {
  expect([validWhole(0, 0), validWhole(8, 1, 8)]).toEqual([null, null])
  for (const bad of ['', 1.5, 0, 9] as const) expect(validWhole(bad, 1, 8)).toBe('Use a whole number, from 1 to 8')
  expect(validWhole(-1, 0)).toBe('Use a whole number, 0 or more')
})

it('joins names without losing what makes them different', () => {
  expect(joinedName('web-1', 'clone')).toBe('web-1-clone')
  expect(joinedName('Shop.web', 'disk0')).toBe('shop-web-disk0')
  const long = joinedName(`${'a'.repeat(56)}-bcdef`, 'clone')
  expect(long).toBe(`${'a'.repeat(56)}-clone`)
  expect(joinedName('b'.repeat(80), '202612301200')).toHaveLength(63)
})
