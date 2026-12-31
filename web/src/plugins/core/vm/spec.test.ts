import { describe, expect, it } from 'vitest'
import { copy, diskBus, diskType, interfaceBinding, networkLabel, nextName, validName, validQuantity, volumeInfo } from './spec'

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
  for (const good of ['20Gi', '512Mi', '1.5Gi', '20G', ' 4Gi ']) expect(validQuantity(good)).toBeNull()
  for (const bad of ['', '20GB', '20 Gi', 'big', '20K']) expect(validQuantity(bad)).toMatch(/2Gi or 512Mi/)
})
