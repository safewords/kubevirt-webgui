/** What the stories of the shell share: where the app went, tasks, and things that move. */
import { defineComponent, h, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { expect, screen, waitFor } from 'storybook/test'
import type { TaskInfo } from '@/api/types'
import { sockets } from '../../../.storybook/kit/mockSocket.js'
import { MINUTE } from './objects'
import { user } from './session'

/** The component, and the address the app is at, for `wentTo`. */
export const withAddress = (component: Component, slot = 'main') => (args: Record<string, unknown>) =>
  defineComponent({
    setup() {
      const route = useRoute()
      return () => h('div', { class: 'flex h-full flex-col' }, [h(slot, { class: 'min-h-0 flex-1' }, h(component, args)), h('span', { class: 'sr-only', 'data-testid': 'address' }, route.fullPath)])
    },
  })
export const wentTo = (path: string) => waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)))

/** On a phone: `globals: PHONE`. */
export const PHONE = { viewport: { value: 'phone' } }

let n = 0
export function task(description: string, extra: Partial<TaskInfo> = {}): TaskInfo {
  const startedAt = Date.now() - 10 * MINUTE + ++n * 1000
  return { id: `UPID:${user.username}:${startedAt.toString(16)}:${n}`, kind: 'vm.start', description, target: { kind: 'VirtualMachine', namespace: 'lab', name: 'web-1' }, user: user.username, startedAt, endedAt: startedAt + 42_000, status: 'ok', ...extra }
}
export const runningTask = (description: string, extra: Partial<TaskInfo> = {}) => task(description, { status: 'running', startedAt: Date.now() - 2 * MINUTE, endedAt: undefined, ...extra })
/** With a log, as the server keeps them. */
export const logged = (info: TaskInfo, ...lines: string[]) => ({ task: info, log: lines.map((text, i) => ({ ts: info.startedAt + i * 1000, text })) })

/**
 * For a story that loses the connection: `beforeEach: losesConnection`. The app
 * connects again by itself, and the next story ends the first `/ws` it finds,
 * which has to be the live one.
 */
export const losesConnection = () => () => void sockets.splice(0, sockets.length, ...sockets.filter((s) => s.readyState === 1))
