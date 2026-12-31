/** Helpers shared by the datacenter screens. */
import { computed, onScopeDispose, ref, type ComputedRef, type Ref } from 'vue'
import { gateway, type RpcError, type Subscription } from '@/api/gateway'
import type { KObject, UserInfo } from '@/api/types'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'
import { useMultiWatch } from '@/stores/watch'

/** A watched collection, and why it may be empty. */
export interface Collection {
  items: Readonly<Ref<KObject[]>>
  /** Not all there yet: an empty list means nothing so far. */
  loading: Readonly<Ref<boolean>>
  /** The user may not list it. */
  denied: Readonly<Ref<boolean>>
  error: Readonly<Ref<RpcError | null>>
  /** There is nothing to list, and that says nothing about the cluster: not allowed, or it failed. */
  missing: Readonly<Ref<boolean>>
  retry(): void
}

/**
 * Watch a namespaced resource cluster-wide when the user may list it that
 * way, otherwise in every namespace they can reach.
 */
export function useScopedWatch(apiVersion: () => string | null, group: string, resource: string, labelSelector?: string): Collection {
  const inv = useInventory()
  const scope: ComputedRef<string[] | null | undefined> = computed(() => {
    const allowed = can({ verb: 'list', group, resource })
    if (allowed === undefined) return undefined
    return allowed ? null : inv.reachableNamespaces
  })
  const watched = useMultiWatch(
    () => {
      const version = apiVersion()
      return version && scope.value !== undefined ? { apiVersion: version, resource, labelSelector } : null
    },
    () => (scope.value === undefined ? [] : scope.value),
  )
  return { ...watched, loading: computed(() => !!apiVersion() && (scope.value === undefined || !watched.synced.value)), denied: ref(false), missing: computed(() => !!watched.error.value && !watched.items.value.length) }
}

/** Watch a cluster-scoped resource, if the cluster serves it and the user may list it. */
export function useClusterWatch(apiVersion: () => string | null, group: string, resource: string): Collection {
  const allowed = computed(() => (apiVersion() ? can({ verb: 'list', group, resource }) : null))
  const watched = useMultiWatch(
    () => (allowed.value ? { apiVersion: apiVersion()!, resource } : null),
    () => null,
  )
  const denied = computed(() => allowed.value === false)
  return { ...watched, loading: computed(() => allowed.value === undefined || !watched.synced.value), denied, missing: computed(() => denied.value || (!!watched.error.value && !watched.items.value.length)) }
}

export interface Usage {
  cpu: number
  memory: number
}

/** What each node uses now, from metrics-server, or why that is not known. */
export function useNodeUsage() {
  const usage = ref<Record<string, Usage>>({})
  const error = ref<string | null>(null)
  let sub: Subscription | null = null
  function retry() {
    sub?.close()
    error.value = null
    sub = gateway.subscribe(
      'metrics.nodes',
      {},
      (event) => {
        if (event.type === 'nodes') {
          usage.value = event.nodes
          error.value = null
        } else if (event.type === 'error') error.value = event.error?.message ?? 'metrics-server gave no answer'
      },
      (reason) => {
        if (reason) error.value = reason.message
      },
    )
  }
  retry()
  onScopeDispose(() => sub?.close())
  return { usage, error, retry }
}

/** `part` of `whole`, or `null` when there is no whole to be part of. */
export const share = (part: number | undefined, whole: number) => (part === undefined || !(whole > 0) ? null : part / whole)

/** The time, moving on every so often, for ages that would otherwise stand still. */
export function useNow(everyMs: number) {
  const now = ref(Date.now())
  const timer = setInterval(() => (now.value = Date.now()), everyMs)
  onScopeDispose(() => clearInterval(timer))
  return now
}

/** `1 disk`, `3 disks`, `2 policies`. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

export const createdAt = (o: KObject) => Date.parse(o.metadata.creationTimestamp ?? '') || 0

export const DEFAULT_CLASS_ANNOTATION = 'storageclass.kubernetes.io/is-default-class'
export const DEFAULT_VIRT_CLASS_ANNOTATION = 'storageclass.kubevirt.io/is-default-virt-class'

export interface Subject {
  kind: string
  name: string
  namespace?: string
}

/** Whether a role binding's subject is this user: by name, through a group, or as the ServiceAccount they signed in with. */
export function isMe(user: UserInfo | null, { kind, name, namespace }: Subject): boolean {
  if (!user) return false
  if (kind === 'Group') return !!user.groups.includes(name)
  return user.username === (kind === 'ServiceAccount' ? `system:serviceaccount:${namespace}:${name}` : name)
}
