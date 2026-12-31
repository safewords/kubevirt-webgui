import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, userEvent, waitFor } from 'storybook/test'
import { registerTaskLogOpener } from '@/services/dialogs'
import { event, HOUR, MINUTE, NAMESPACE, stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { useTasks } from '@/stores/tasks'
import { panel } from '@/test/story'
import VmEvents from './VmEvents.vue'

const meta = {
  title: 'Virtual machine/VmEvents',
  component: VmEvents as never,
  render: panel(VmEvents, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
  beforeEach: () => useTasks().start(),
} satisfies Meta
export default meta
type Story = StoryObj

const now = Date.now()
const task = (id: string, status: string, rest: object = {}, target: object = {}) => ({
  task: { id, kind: 'vm.start', description: `Start ${id}`, target: { kind: 'VirtualMachine', namespace: NAMESPACE, name: 'web-1', ...target }, user: 'ada@example.com', startedAt: now - HOUR, endedAt: now - HOUR + MINUTE, status, ...rest },
  log: [],
})
const about = (kind: string, name: string, message: string) => event(message.replaceAll(' ', '-'), { kind, name, namespace: NAMESPACE }, { message })

export const History: Story = {
  parameters: {
    app: {
      tasks: [task('one', 'ok'), task('two', 'error', { message: 'no node has room for it' }), task('three', 'running', { endedAt: undefined }), task('four', 'ok', {}, { name: 'database' })],
      objects: () => [
        ...usualObjects(),
        stoppedVm('web-1-db'),
        about('VirtualMachine', 'web-1', 'about the machine'),
        about('Pod', 'virt-launcher-web-1-x7k2p', 'about its pod'),
        about('PersistentVolumeClaim', 'web-1-root', 'about its disk'),
        about('VirtualMachineInstanceMigration', 'web-1-migration-abc12', 'about its migration'),
        about('Pod', 'virt-launcher-web-1-db-q9w8e', 'about the pod of another'),
        about('VirtualMachine', 'web-1-db', 'about another machine'),
        about('VirtualMachine', 'web-10', 'about web ten'),
        event('no-name', {} as never, { message: 'about nothing' }),
      ],
    },
  },
  async play({ canvas }) {
    const opened = fn()
    registerTaskLogOpener(opened)
    await expect(await canvas.findByText('no node has room for it')).toBeVisible()
    await expect(canvas.getByText('running')).toBeVisible()
    await expect(canvas.queryByText('Start four')).toBeNull()
    const logs = canvas.getAllByRole('button', { name: /Log of the task started/ })
    await expect(logs).toHaveLength(3)
    logs[0].focus()
    await userEvent.keyboard('{Enter}')
    await expect(opened).toHaveBeenCalledTimes(1)
    await userEvent.dblClick(canvas.getByText('Start two'))
    await expect(opened).toHaveBeenLastCalledWith('two')

    for (const mine of ['about the machine', 'about its pod', 'about its disk', 'about its migration']) await expect(await canvas.findByText(mine)).toBeInTheDocument()
    for (const other of ['about the pod of another', 'about another machine', 'about web ten', 'about nothing']) await waitFor(() => expect(canvas.queryByText(other)).toBeNull())
  },
}

export const Nothing: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/No tasks for this VM/)).toBeInTheDocument()
    await expect(await canvas.findByText(/No events/)).toBeInTheDocument()
  },
}
