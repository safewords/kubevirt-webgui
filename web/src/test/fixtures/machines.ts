/** What the stories of a virtual machine's screens and dialogs share. */
import { defineComponent, h, onMounted, type Component } from 'vue'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { useObjectContext } from '@/components/layout/objectContext'
import { openDialog } from '@/services/dialogs'
import type { KObject } from '@/api/types'
import { gatewaySettled } from '../gateway'
import { closed, type On } from '../story'
import { NAMESPACE } from './objects'

const at = (resource: string) => ({ apiVersion: 'kubevirt.io/v1', resource, namespace: NAMESPACE, name: 'web-1' })
/** Where the cluster keeps `web-1`, and its running instance. */
export const APP = at('virtualmachines')
export const INSTANCE = at('virtualmachineinstances')

/**
 * `render` for a dialog about a VM. It is given the live context, as the
 * screen under it gives it, so it sees what changes while it is open.
 * `args.on` opens it for another VM than `web-1`.
 */
export const vmDialog = (component: Component) => (args: { on?: On } & Record<string, unknown>) =>
  defineComponent({
    setup() {
      const { on = { kind: 'vm', name: 'web-1', namespace: NAMESPACE }, ...props } = args
      const { ctx } = useObjectContext(on)
      const Opener = defineComponent({
        setup() {
          const open = async () => closed(await openDialog(component, { ...props, ctx }))
          onMounted(async () => {
            closed.mockClear()
            document.getElementById('opener')!.focus()
            // Its instance is there by the time someone opens a dialog.
            await gatewaySettled()
            void open()
          })
          return () => h('button', { id: 'opener', class: 'btn', onClick: open }, 'Open the dialog')
        },
      })
      return () => h('main', { class: 'p-4' }, [h('h1', { class: 'sr-only' }, 'A page'), ctx.synced ? h(Opener) : null])
    },
  })

/** The dialog, once it is there. */
export const opened = () => screen.findByRole('dialog')

/** `play` of a dialog that is closed again without doing anything. */
export async function closedAgain() {
  await opened()
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  await waitFor(() => expect(document.getElementById('opener')).toHaveFocus())
}

/** Pressed again before the screen could show that it had been. */
export function twice(button: HTMLElement) {
  button.click()
  button.click()
}

const object = (apiVersion: string, kind: string, name: string, rest: object, created = new Date().toISOString()): KObject =>
  ({ apiVersion, kind, metadata: { name, namespace: NAMESPACE, uid: `${kind}-${name}`, resourceVersion: '1', creationTimestamp: created }, ...rest }) as KObject

export const snapshot = (name: string, rest: object = {}, created?: string) =>
  object('snapshot.kubevirt.io/v1beta1', 'VirtualMachineSnapshot', name, { spec: { source: { apiGroup: 'kubevirt.io', kind: 'VirtualMachine', name: 'web-1' } }, status: { readyToUse: true, phase: 'Succeeded' }, ...rest }, created)

export const restore = (name: string, rest: object = {}, created?: string) =>
  object('snapshot.kubevirt.io/v1beta1', 'VirtualMachineRestore', name, { spec: { target: { apiGroup: 'kubevirt.io', kind: 'VirtualMachine', name: 'web-1' }, virtualMachineSnapshotName: 'before-upgrade' }, status: { complete: true }, ...rest }, created)

export const migration = (name: string, rest: object = {}, created?: string) =>
  object('kubevirt.io/v1', 'VirtualMachineInstanceMigration', name, { spec: { vmiName: 'web-1' }, status: { phase: 'Succeeded' }, ...rest }, created)

export const attachment = (name: string) => object('k8s.cni.cncf.io/v1', 'NetworkAttachmentDefinition', name, { spec: { config: '{}' } })

/** `afterEach` of a panel that can have nothing to focus: in the app, what is around it takes the keyboard to scroll. */
export const scrollable = ({ canvasElement }: { canvasElement: HTMLElement }) => void (canvasElement.querySelector('main')!.tabIndex = 0)
