/** How stories show a panel of an object, and a dialog. */
import { defineComponent, h, onMounted, type Component } from 'vue'
import { fn } from 'storybook/test'
import { useObjectContext } from '@/components/layout/objectContext'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { openDialog } from '@/services/dialogs'
import { usualObjects } from './fixtures/objects'

export interface On {
  kind: string
  name?: string
  namespace?: string
}

/**
 * `render` for an object's panel. It is given the object's live context, so a
 * change a play function makes in the cluster reaches the screen as in the app.
 * `args.on` shows another object.
 */
export const panel = (component: Component, on: On) => (args: { on?: On } & Record<string, unknown>) =>
  defineComponent({
    setup() {
      const { on: other, ...props } = args
      const { ctx } = useObjectContext(other ?? on)
      return () => h('main', { class: 'h-full overflow-auto', tabindex: 0 }, ctx.synced ? [h('h1', { class: 'sr-only' }, ctx.name || 'Datacenter'), h(component, { ...props, ctx })] : [])
    },
  })

/** What the dialog handed back when it closed: `undefined` when it was cancelled. */
export const closed = fn().mockName('closed')

/** `render` for a dialog. It opens the way the app opens it, from a button that gets the focus back. */
export const dialog = (component: Component) => (args: Record<string, unknown>) =>
  defineComponent({
    setup() {
      const open = async () => closed(await openDialog(component, args))
      onMounted(() => {
        closed.mockClear()
        document.getElementById('opener')!.focus()
        void open()
      })
      return () => h('main', { class: 'p-4' }, [h('h1', { class: 'sr-only' }, 'A page'), h('button', { id: 'opener', class: 'btn', onClick: open }, 'Open the dialog')])
    },
  })

const KINDS: Record<string, { kind: string; related?: Record<string, string> }> = {
  node: { kind: 'Node' },
  namespace: { kind: 'Namespace' },
  vm: { kind: 'VirtualMachine', related: { vmi: 'VirtualMachineInstance' } },
  disk: { kind: 'PersistentVolumeClaim', related: { dataVolume: 'DataVolume' } },
}

/** The context an action or a dialog is opened with, as it is at that moment. */
export function contextOf({ kind, name = '', namespace }: On, objects: KObject[] = usualObjects()): ObjectContext {
  const find = (k: string) => objects.find((o) => o.kind === k && o.metadata.name === name && o.metadata.namespace === namespace) ?? null
  return {
    kind,
    name,
    namespace,
    object: KINDS[kind] ? find(KINDS[kind].kind) : null,
    related: Object.fromEntries(Object.entries(KINDS[kind]?.related ?? {}).map(([key, k]) => [key, find(k)])),
    synced: true,
  }
}
