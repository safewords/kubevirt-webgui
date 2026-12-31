import { beforeEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import { registry } from '@/plugins/registry'
import { closeDialog, dialogState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { calls } from '@/test/gateway'
import { NAMESPACE } from '@/test/fixtures/objects'
import { contextOf } from '@/test/story'

const on = (name: string, namespace = NAMESPACE) => contextOf({ kind: 'vm', name, namespace })
const action = (id: string) => registry.actions.find((a) => a.kind === 'vm' && a.id === id)!
const dialog = () => dialogState.stack.at(-1)!
const answer = (result?: unknown) => closeDialog(dialog().id, result)

beforeEach(() => startApp())

it('acts on the VM it asked about, though another one is on screen by then', async () => {
  const screen = reactive(on('web-1')) as ObjectContext
  void action('stop').run(screen)
  Object.assign(screen, on('database'))
  answer({ options: {} })
  await vi.waitFor(() => expect(calls('vm.stop')).toEqual([{ namespace: NAMESPACE, name: 'web-1', force: true }]))
})
