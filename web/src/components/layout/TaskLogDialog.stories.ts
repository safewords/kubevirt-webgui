import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { dialog } from '@/test/story'
import { logged, PHONE, runningTask, task } from '@/test/fixtures/shell'
import { announceTask, calls, fail, never } from '@/test/gateway'
import { useTasks } from '@/stores/tasks'
import TaskLogDialog from './TaskLogDialog.vue'

const running = runningTask('Create lab/web-1', { kind: 'vm.create', progress: { done: 2 * 1024 ** 3, total: 8 * 1024 ** 3, unit: 'bytes', rate: 90 * 1024 ** 2, detail: 'Importing the disk' } })
const ending = runningTask('Move lab/web-1')
const done = task('Start lab/web-1')
const failed = task('Drain heron', { status: 'error', kind: 'node.drain', target: { kind: 'Node', name: 'heron' }, message: 'web-1 cannot be moved' })
const chatty = runningTask('Import from Proxmox')

const meta = {
  title: 'Layout/TaskLogDialog',
  component: TaskLogDialog,
  render: dialog(TaskLogDialog),
  args: { id: done.id },
  parameters: {
    app: {
      tasks: [
        logged(running, 'Create lab/web-1', 'Waiting for the disk'),
        logged(ending, 'Move lab/web-1'),
        logged(done, 'Start lab/web-1', 'Scheduled on heron', 'TASK OK'),
        logged(failed, 'Drain heron', 'TASK ERROR: web-1 cannot be moved'),
        logged(chatty, ...Array.from({ length: 80 }, (_, i) => `Copied block ${i + 1}`)),
      ],
    },
  },
  beforeEach: () => useTasks().start(),
} satisfies Meta<typeof TaskLogDialog>
export default meta
type Story = StoryObj<typeof meta>

const viewer = () => screen.findByRole('dialog', { name: /^Task viewer/ })
const button = (name: string) => screen.getByRole('button', { name })
const output = () => screen.findByRole('region', { name: 'Output of the task' })

export const Finished: Story = {
  async play() {
    await expect(await output()).toHaveTextContent('Scheduled on heron')
    await expect(await output()).toHaveTextContent(/\d{2}:\d{2}:\d{2} Start lab\/web-1/)
    await expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    await userEvent.click(button('Status'))
    await expect(button('Status')).toHaveAttribute('aria-pressed', 'true')
    await expect(within(await viewer()).getByText('42s')).toBeVisible()
    await expect(screen.getByText('VirtualMachine lab/web-1')).toBeVisible()
    await userEvent.click(button('Output'))
    await output()
  },
}

export const Failed: Story = {
  args: { id: failed.id },
  async play() {
    await expect(await output()).toHaveTextContent('TASK ERROR: web-1 cannot be moved')
    await userEvent.click(button('Status'))
    await expect(screen.getByText('error: web-1 cannot be moved')).toBeVisible()
    await expect(screen.getByText('Node heron')).toBeVisible()
  },
}

/** It can be stopped. */
export const Running: Story = {
  args: { id: running.id },
  async play() {
    await expect(await screen.findByText('Importing the disk')).toBeVisible()
    await output()
    await userEvent.click(button('Stop'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop/ })).toBeNull())
    await expect(calls('tasks.stop')).toEqual([{ id: running.id }])
    await expect(await output()).toHaveTextContent('stopped by the user')
  },
}

export const CannotBeStopped: Story = {
  args: { id: ending.id },
  parameters: { app: { gateway: { 'tasks.stop': fail(409, 'Conflict', 'it is about to end') } } },
  async play() {
    await output()
    await userEvent.click(button('Stop'))
    await waitFor(() => expect(screen.getByText('it is about to end')).toBeVisible())
    await waitFor(() => expect(button('Stop')).toBeEnabled())
    await userEvent.click(button('Status'))
    await expect(screen.getByText(/^2m/)).toBeVisible()
  },
}

/** New lines come into sight, unless someone scrolled up to read. */
export const Follows: Story = {
  args: { id: chatty.id },
  async play() {
    const box = await output()
    const gap = () => box.scrollHeight - box.scrollTop - box.clientHeight
    await waitFor(() => expect(gap()).toBeLessThan(5))
    announceTask(chatty, { ts: Date.now(), text: 'Copied block 81' })
    await within(box).findByText('Copied block 81')
    await waitFor(() => expect(gap()).toBeLessThan(5))
    box.scrollTop = 0
    announceTask(chatty, { ts: Date.now(), text: 'Copied block 82' })
    await within(box).findByText('Copied block 82')
    await expect(box.scrollTop).toBe(0)
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'tasks.detail': never } } },
  async play() {
    await expect(await screen.findByText('Reading the task…')).toBeVisible()
  },
}

/** The server was restarted since, or it is someone else's. */
let found = false
export const NotThere: Story = {
  args: { id: 'UPID:gone' },
  parameters: { app: { gateway: { 'tasks.detail': () => (found ? { task: { ...done, id: 'UPID:gone' }, log: [] } : fail(404, 'NotFound', 'no such task')({} as never)) } } },
  beforeEach: () => void (found = false),
  async play() {
    await expect(await screen.findByText('Could not load this task')).toBeVisible()
    await expect(await screen.findByRole('dialog', { name: 'Task viewer: UPID:gone' })).toBeVisible()
    found = true
    await userEvent.click(button('Try again'))
    await output()
  },
}

export const Phone: Story = {
  globals: PHONE,
  args: { id: failed.id },
  async play() {
    await output()
    await userEvent.click(button('Status'))
    await expect(screen.getByText('Unique task ID')).toBeVisible()
  },
}
