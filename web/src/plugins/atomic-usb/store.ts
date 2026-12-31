/** Live UsbDevices and UsbDeviceClaims, shared by every atomic-usb screen and the tree. */
import { defineStore } from 'pinia'
import { computed } from 'vue'
import type { KObject } from '@/api/types'
import { useMultiWatch, useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { useInventory } from '@/plugins/core/inventory'
import { gateway } from '@/api/gateway'
import { confirm, run } from '@/services/dialogs'

export const API = 'atomicusb.safewords.io/v1alpha1'

let created = false

export const useUsb = defineStore('atomic-usb', () => {
  created = true
  const inv = useInventory()
  const devicesWatch = useWatch(() => ({ apiVersion: API, resource: 'usbdevices' }))
  const listsClaims = computed(() => can({ verb: 'list', group: 'atomicusb.safewords.io', resource: 'usbdeviceclaims' }))
  const claimsWatch = useMultiWatch(
    () => ({ apiVersion: API, resource: 'usbdeviceclaims' }),
    () => (listsClaims.value === undefined ? [] : listsClaims.value ? null : inv.reachableNamespaces),
  )

  const byName = (a: KObject, b: KObject) => a.metadata.name.localeCompare(b.metadata.name)
  const devices = computed(() => [...devicesWatch.items.value].sort(byName))
  const claims = computed(() => [...claimsWatch.items.value].sort(byName))

  return {
    devices,
    claims,
    devicesSynced: devicesWatch.synced,
    devicesError: devicesWatch.error,
    retryDevices: devicesWatch.retry,
    // Watching nothing yet is not the same as having seen that there is nothing.
    claimsSynced: computed(() => listsClaims.value !== undefined && claimsWatch.synced.value),
    claimsError: claimsWatch.error,
    retryClaims: claimsWatch.retry,
  }
})

/** Stop the store's watches, if it was ever used. */
export function disposeUsbStore() {
  if (!created) return
  useUsb().$dispose()
  created = false
}

export function deviceLabel(device: KObject): string {
  const product = device.spec?.product ?? device.spec?.manufacturer
  return product ? `${product} (${device.spec?.vendorId}:${device.spec?.productId})` : `${device.spec?.vendorId}:${device.spec?.productId}`
}

/** Who has it: a VM, or for a claim without one the program outside the cluster it is leased to. */
export const holderOf = ({ namespace, claim, vmName, consumer }: { namespace: string; claim: string; vmName?: string; consumer?: string }) => (vmName ? `${namespace}/${vmName}` : consumer || `${namespace}/${claim}`)
export const claimHolder = ({ metadata, spec }: KObject) => holderOf({ namespace: metadata.namespace!, claim: metadata.name, vmName: spec?.vmName, consumer: spec?.external?.consumer })

/** A device with a serial of its own is known again wherever it is plugged in. */
export const followable = (device: KObject | null) => !!device?.spec?.serial && String(device.spec.identity ?? '').startsWith('Serial')

const claims = (verb: string, namespace?: string) => can({ verb, group: 'atomicusb.safewords.io', resource: 'usbdeviceclaims', namespace }) !== false
/** Attaching creates a claim, detaching deletes one. Not known yet counts as allowed. */
export const canAttach = (namespace?: string) => claims('create', namespace)
export const canDetach = (namespace?: string) => claims('delete', namespace)
/** Whether there is any namespace whose machines may be given a device. */
export const canAttachSomewhere = () => canAttach() || useInventory().reachableNamespaces.some(canAttach)

export async function detachClaim(claim: KObject) {
  const ok = await confirm({
    title: 'Detach USB device',
    message: `Detach ${claim.status?.deviceName ?? claim.metadata.name} from ${claimHolder(claim)}? The claim is deleted and the device is released. A running guest sees it unplugged.`,
    confirmText: 'Detach',
    danger: true,
  })
  if (ok) await run('Detach USB device', () => gateway.call('usb.detach', { namespace: claim.metadata.namespace, claim: claim.metadata.name }))
}
