/**
 * The app around a story or a test: a server to talk to, a session, the
 * cluster's capabilities and the built-in plugins, new each time.
 */
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { resetSockets, sockets } from '../../.storybook/kit/mockSocket.js'
import { asked, greetWith, setScenario, type Scenario } from './gateway'
import { usualObjects } from './fixtures/objects'
import { hello } from './fixtures/session'
import { gateway, type Hello } from '@/api/gateway'
import { dialogState, dismissToast, openDialog, registerConfirmComponent, registerPromptComponent, registerTaskLogOpener, toastState } from '@/services/dialogs'
import { install, registry } from '@/plugins/registry'
import core from '@/plugins/core'
import atomicUsb from '@/plugins/atomic-usb'
import { resetAccess } from '@/stores/access'
import { useCluster } from '@/stores/cluster'
import { useSession } from '@/stores/session'
import { resetWatches } from '@/stores/watch'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import PromptDialog from '@/components/ui/PromptDialog.vue'
import TaskLogDialog from '@/components/layout/TaskLogDialog.vue'

export interface AppOptions extends Omit<Scenario, 'objects'> {
  /** The cluster's objects. A function, because Storybook merges parameters. */
  objects?: () => NonNullable<Scenario['objects']>
  /** `anonymous`: nobody is signed in. */
  session?: 'signed-in' | 'anonymous'
  /** `silent`: the server never says hello. `lost`: the connection has dropped. */
  connection?: 'open' | 'silent' | 'lost'
  hello?: Partial<Hello>
  /** Leave the cluster unread, as in the first moment after signing in. */
  cold?: boolean
  theme?: 'light' | 'dark'
  /** More of `kve.ui`, the browser's stored layout. */
  ui?: object
}

let pinia: Pinia | null = null
export const currentPinia = () => pinia!

export async function startApp({ objects = usualObjects, session = 'signed-in', connection = 'open', hello: greeting = {}, cold = false, theme = 'light', ui = {}, ...scenario }: AppOptions = {}) {
  // Whatever the one before left open.
  dialogState.stack.splice(0)
  for (const { id } of [...toastState.toasts]) dismissToast(id)
  resetWatches()
  resetAccess()
  gateway.closeAllSubscriptions()
  if (gateway.state.value !== 'closed') sockets.findLast((s) => new URL(s.url).pathname === '/ws')?.drop()
  if (pinia) disposePinia(pinia)
  resetSockets()
  Object.assign(registry, { plugins: [], kinds: {}, panels: [], actions: [], treeViews: [], createItems: [], settings: [] })

  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('kve.ui', JSON.stringify({ theme, ...ui }))
  if (session === 'signed-in') localStorage.setItem('kve.ticket', JSON.stringify({ ticket: 'ticket-for-stories', expires: Math.floor(Date.now() / 1000) + 8 * 3600 }))

  setScenario({ ...scenario, objects: objects() })
  greetWith({ silent: connection === 'silent', greeting: { ...hello, ...greeting } })
  pinia = createPinia()
  setActivePinia(pinia)
  registerConfirmComponent(ConfirmDialog)
  registerPromptComponent(PromptDialog)
  registerTaskLogOpener((id) => openDialog(TaskLogDialog, { id }))

  gateway.onOpen = () => useSession().resume()
  gateway.onSessionExpired = () => useSession().expired()
  gateway.connect()
  if (connection === 'silent') return
  await gateway.whenHello()
  if (session === 'signed-in' && !cold) {
    const cluster = useCluster()
    await cluster.load()
    for (const plugin of [core, atomicUsb]) install(plugin, 'builtin', (spec) => cluster.has(spec))
  }
  if (connection === 'lost') sockets.at(-1)!.drop()
  // What a story asks for is what its own component asks for.
  asked.length = 0
}
