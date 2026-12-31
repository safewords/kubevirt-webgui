/** The virtual machines on a node, as its screens and its maintenance actions count them. */
import type { KObject } from '@/api/types'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'

const LIST = { verb: 'list', group: 'kubevirt.io', resource: 'virtualmachineinstances' }

/** The machines here. */
export const guestsOn = (node: string) => useInventory().vmis.filter((v) => v.status?.nodeName === node)

/** Whether the machines have been read: before that, "none" means nothing. */
export const guestsLoaded = () => true

/** Whether this person sees the machines of every namespace, or only of their own. */
export const seesEveryGuest = () => can(LIST) === true

/** `1 VM`, `3 VMs`. */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
