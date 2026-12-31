import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KObject } from '@/api/types'
import type { TreeNode } from '@/plugins/registry'
import { startApp } from '@/test/app'
import { theCluster } from '@/test/gateway'
import { attachedTo, leasedOutside, usbClaim, usbDevice, usbObjects, usbReady } from '@/test/fixtures/usb'
import { usbTreeView } from './tree'

const show = async (objects: KObject[]) => {
  await startApp({ objects: () => objects })
  usbTreeView.setup!()
  const wanted = objects.filter((o) => o.kind === 'UsbDevice').length
  await vi.waitFor(() => expect(usbTreeView.build().flatMap((n) => n.children!).reduce((n, node) => n + node.children!.length, 0)).toBe(wanted))
}
const nodes = () => usbTreeView.build()[0].children!
const leaves = () => Object.fromEntries(nodes().flatMap((n) => n.children!).map((leaf) => [leaf.label, leaf])) as Record<string, TreeNode>

describe('the USB view', () => {
  beforeEach(() => show(usbObjects()))

  it('files devices under the node they are plugged into, and leaves out nodes without any', () => {
    expect(usbTreeView.build()[0]).toMatchObject({ label: 'Datacenter', to: { kind: 'datacenter' } })
    expect(nodes().map((n) => [n.label, n.hint, n.to])).toEqual([
      ['heron', '1', { kind: 'node', name: 'heron', panel: 'usb' }],
      ['kestrel', '2', { kind: 'node', name: 'kestrel', panel: 'usb' }],
      ['plover', '2', { kind: 'node', name: 'plover', panel: 'usb' }],
    ])
  })

  it('opens the VM of an attached device, and the node of a free one', () => {
    expect(leaves()['Serial radio']).toMatchObject({ hint: '→ web-1', badge: 'running', iconClass: 'text-accent', to: { kind: 'vm', name: 'web-1', namespace: 'virtual-machines', panel: 'usb' }, tags: ['Serial radio (1209:0001)', 'A1B2C3D4'] })
    expect(leaves()['Backup drive']).toMatchObject({ hint: '2-1', badge: undefined, iconClass: 'text-fg', to: { kind: 'node', name: 'kestrel', panel: 'usb' } })
    // No serial: nothing to find it by but its ids.
    expect(leaves()['Example Instruments'].tags).toEqual(['Example Instruments (1209:0003)'])
  })

  it('marks a device that is unplugged, and one whose node fell silent', () => {
    expect(leaves()['Licence key']).toMatchObject({ badge: 'warning', iconClass: 'text-fg-subtle' })
    expect(leaves()['Meter']).toMatchObject({ badge: 'error', iconClass: 'text-fg-subtle' })
  })

  it('follows a device that is plugged in elsewhere', async () => {
    theCluster().change({ apiVersion: 'atomicusb.safewords.io/v1alpha1', resource: 'usbdevices', name: 'usb-1209-0002-0f1e2d3c' }, { status: { node: 'heron' } })
    await vi.waitFor(() => expect(nodes()[0].hint).toBe('2'))
  })
})

it('names the program a device is leased to outside the cluster, and links to no VM', async () => {
  const bare = usbClaim('bare', '')
  await show([...usbReady(), ...leasedOutside(), usbDevice('usb-bare', { spec: { product: 'Old lease' }, status: { attachedTo: attachedTo(bare) } })])
  expect(leaves()['Card reader']).toMatchObject({ hint: '→ usb-relay/front-desk', to: { kind: 'node', name: 'heron', panel: 'usb' } })
  expect(leaves()['Old lease'].hint).toBe('→ virtual-machines/bare')
})

it('keeps a device that no node has reported apart', async () => {
  await show([...usbReady(), { ...usbDevice('usb-new', { spec: { product: null, manufacturer: null } }), status: undefined }])
  expect(nodes()).toMatchObject([{ label: '(unplugged)', to: undefined, children: [{ label: '1209:0001', to: undefined }] }])
})
