/** The virtual machines on a node, as its screens and its maintenance actions count them. */
import type { KObject } from '@/api/types'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'
import { liveInstance } from '@/util/kubevirt'

const LIST = { verb: 'list', group: 'kubevirt.io', resource: 'virtualmachineinstances' }

/** The machines here, without those that have finished and only wait to be cleaned up. */
export const guestsOn = (node: string) => useInventory().vmis.filter((v) => v.status?.nodeName === node && liveInstance(v))

/** Whether the machines have been read: before that, "none" means nothing. */
export const guestsLoaded = () => can(LIST) !== undefined && useInventory().synced

/** Whether this person sees the machines of every namespace, or only of their own. */
export const seesEveryGuest = () => can(LIST) === true

export function migrating(vmi: KObject): boolean {
  return useInventory().migrations.some((m) => m.metadata.namespace === vmi.metadata.namespace && m.spec?.vmiName === vmi.metadata.name && !['Succeeded', 'Failed'].includes(m.status?.phase))
}

/** `1 VM`, `3 VMs`. */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
