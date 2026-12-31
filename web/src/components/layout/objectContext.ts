/** The live context of one object: what its panels and actions are given. */
import { computed, reactive, watch } from 'vue'
import { registry, type ObjectContext } from '@/plugins/registry'
import { useObject, useWatch } from '@/stores/watch'

export function useObjectContext(props: { kind: string; name?: string; namespace?: string }) {
  const kind = computed(() => registry.kinds[props.kind])
  const ref_ = computed(() => ({ name: props.name ?? '', namespace: props.namespace }))

  const primary = useObject(() => (kind.value?.resource && props.name ? kind.value.resource(ref_.value) : null))

  // Related objects: a fixed set of keys per kind, each its own watch.
  const relatedParams = computed(() => (kind.value?.related && props.name ? kind.value.related(ref_.value) : {}))
  const relatedKeys = computed(() => Object.keys(relatedParams.value))
  // Up to four related watches; a kind names which keys fill them.
  const slots = [0, 1, 2, 3].map((index) => useWatch(() => {
    const key = relatedKeys.value[index]
    return key ? relatedParams.value[key] : null
  }))

  const ctx = reactive<ObjectContext>({
    kind: props.kind,
    name: props.name ?? '',
    namespace: props.namespace,
    object: null,
    related: {},
    synced: false,
  })

  watch(
    () => [props.kind, props.name, props.namespace, primary.object.value, primary.synced.value, relatedKeys.value, ...slots.map((s) => s.items.value)] as const,
    () => {
      ctx.kind = props.kind
      ctx.name = props.name ?? ''
      ctx.namespace = props.namespace
      ctx.object = primary.object.value
      ctx.synced = kind.value?.resource ? primary.synced.value : true
      const related: Record<string, any> = {}
      relatedKeys.value.forEach((key, index) => (related[key] = slots[index]?.items.value[0] ?? null))
      ctx.related = related
    },
    { immediate: true },
  )

  return { kind, ctx, primary }
}
