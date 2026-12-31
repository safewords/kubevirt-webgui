/**
 * atomic-usb's objects as its controller writes them, and what `usb.attach`
 * and `usb.detach` do to the cluster (src/extensions/atomic_usb.rs).
 *
 * The products are invented; 1209 is the vendor id set aside for open
 * hardware, and its first product ids are for testing.
 */
import type { KObject } from '@/api/types'
import { startTask, type Answer } from '../gateway'
import { DAY, HOUR, MINUTE, NAMESPACE, ago, merge, usualObjects } from './objects'

type Extra = Record<string, any>
const API = 'atomicusb.safewords.io/v1alpha1'
const DEVICES = { apiVersion: API, resource: 'usbdevices' }
const CLAIMS = { apiVersion: API, resource: 'usbdeviceclaims' }

/** The controller leaves out what it does not know: `null` in `extra` removes a field. */
const told = (base: Extra, extra: Extra): KObject => JSON.parse(JSON.stringify(merge(base, extra), (_, value) => (value === null ? undefined : value)))

export function usbDevice(name: string, extra: Extra = {}): KObject {
  return told(
    {
      apiVersion: API,
      kind: 'UsbDevice',
      metadata: { name, uid: `usbdevice-${name}`, resourceVersion: '4000', creationTimestamp: ago(6 * DAY), labels: {}, annotations: {} },
      spec: { vendorId: '1209', productId: '0001', serial: 'A1B2C3D4', manufacturer: 'Example Instruments', product: 'Serial radio', bcdDevice: '0100', identity: 'Serial' },
      status: {
        phase: 'Available',
        node: 'kestrel',
        portPath: '1-2',
        busNum: 1,
        devNum: 4,
        speed: '12',
        deviceClass: '00',
        interfaceClasses: ['ff'],
        exporter: { address: '10.42.2.7', port: 7575, pod: 'atomic-usb-agent-kestrel' },
        lastSeen: ago(20_000),
      },
    },
    extra,
  )
}

export function usbClaim(name: string, vm: string, extra: Extra = {}, namespace = NAMESPACE): KObject {
  return told(
    {
      apiVersion: API,
      kind: 'UsbDeviceClaim',
      metadata: { name, namespace, uid: `usbdeviceclaim-${namespace}-${name}`, resourceVersion: '4001', creationTimestamp: ago(5 * DAY), labels: {}, annotations: {} },
      spec: { vmName: vm, selector: { vendorId: '1209', productId: '0001', serial: 'A1B2C3D4' } },
    },
    extra,
  )
}

/** The lease the controller writes on a device. */
export const attachedTo = (claim: KObject) => ({ namespace: claim.metadata.namespace, claim: claim.metadata.name, claimUid: claim.metadata.uid, vmName: claim.spec.vmName, since: ago(5 * DAY) })

const passthrough = { spec: { template: { spec: { domain: { devices: { clientPassthrough: {} } } } } } }
const runningWithIt = { spec: { domain: { devices: { clientPassthrough: {} } } } }

/** The usual cluster, with `web-1` and `database` ready for USB. */
export function usbReady(): KObject[] {
  return usualObjects().map((o) => {
    if (!['web-1', 'database'].includes(o.metadata.name)) return o
    return o.kind === 'VirtualMachine' ? merge(o, passthrough) : o.kind === 'VirtualMachineInstance' ? merge(o, runningWithIt) : o
  })
}

/**
 * A radio attached to `web-1`, a free drive, a free adapter without a serial,
 * a device that was pulled out, and one whose node fell silent.
 */
export function usbObjects(): KObject[] {
  const radio = usbClaim('web-1-radio', 'web-1', {
    status: {
      phase: 'Attached',
      deviceName: 'usb-1209-0001-a1b2c3d4',
      sourceNode: 'kestrel',
      slot: 3,
      message: 'usb-1209-0001-a1b2c3d4 on kestrel is attached to web-1',
      connection: { state: 'Connected', node: 'heron', deviceName: 'usb-1209-0001-a1b2c3d4', slot: 3, since: ago(3 * DAY) },
    },
  })
  return [
    ...usbReady(),
    usbDevice('usb-1209-0001-a1b2c3d4', { status: { attachedTo: attachedTo(radio) } }),
    usbDevice('usb-1209-0002-0f1e2d3c', { spec: { productId: '0002', serial: '0F1E2D3C', product: 'Backup drive' }, status: { node: 'kestrel', portPath: '2-1', speed: '5000', interfaceClasses: ['08'] } }),
    usbDevice('usb-1209-0003-heron-1-4', { spec: { productId: '0003', serial: null, product: null, identity: 'PortPath' }, status: { node: 'heron', portPath: '1-4', deviceClass: 'ff', interfaceClasses: ['ff'] } }),
    usbDevice('usb-1209-0004-5566', { spec: { productId: '0004', serial: '5566', product: 'Licence key' }, status: { phase: 'Unplugged', node: 'plover', portPath: '1-1', exporter: null, lastSeen: ago(2 * HOUR), interfaceClasses: ['03'] } }),
    usbDevice('usb-1209-0005-7788', { spec: { productId: '0005', serial: '7788', product: 'Meter' }, status: { phase: 'Lost', node: 'plover', portPath: '1-3', exporter: null, lastSeen: ago(40 * MINUTE) } }),
    radio,
  ]
}

/** Leased to a program outside KubeVirt: the claim names no VM. */
export function leasedOutside(): KObject[] {
  const consumer = 'usb-relay/front-desk'
  const claim = usbClaim('front-desk', '', { spec: { vmName: null, external: { consumer }, selector: { deviceName: 'usb-1209-0006-99aa' } }, status: { phase: 'Leased', deviceName: 'usb-1209-0006-99aa', sourceNode: 'heron', message: `usb-1209-0006-99aa on heron is leased to ${consumer}` } })
  return [usbDevice('usb-1209-0006-99aa', { spec: { productId: '0006', serial: '99AA', product: 'Card reader' }, status: { node: 'heron', portPath: '1-5', interfaceClasses: ['0b'], attachedTo: { ...attachedTo(claim), vmName: '', consumer } } }), claim]
}

/** The server's side of attaching and detaching: a task, and the claim made or gone. */
export const usbGateway: Record<string, Answer> = {
  'usb.attach': ({ params: { namespace, vm, device, claim, follow = true }, cluster }) => {
    const { spec } = cluster.get({ ...DEVICES, name: device })
    const bySerial = follow && spec.serial && spec.identity.startsWith('Serial')
    const name = claim || `${vm}-${device}`.slice(0, 63).replace(/-+$/, '')
    cluster.create({ ...CLAIMS, namespace }, { metadata: { name }, spec: { vmName: vm, selector: { vendorId: spec.vendorId, productId: spec.productId, ...(bySerial ? { serial: spec.serial } : { deviceName: device }) } } } as unknown as KObject)
    return startTask('usb.attach', { kind: 'VirtualMachine', namespace, name: vm }, `Attach USB ${device} to ${namespace}/${vm}`)
  },
  'usb.detach': ({ params: { namespace, claim }, cluster }) => {
    cluster.delete({ ...CLAIMS, namespace, name: claim })
    for (const device of cluster.list(DEVICES)) if (device.status?.attachedTo?.claim === claim) cluster.change({ ...DEVICES, name: device.metadata.name }, { status: { attachedTo: null } })
    return startTask('usb.detach', { kind: 'UsbDeviceClaim', namespace, name: claim }, `Detach USB claim ${namespace}/${claim}`)
  },
}
