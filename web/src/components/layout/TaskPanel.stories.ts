import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { event, NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { logged, PHONE, runningTask, task } from '@/test/fixtures/shell'
import { calls, finishTask, startTask, theCluster } from '@/test/gateway'
import { useUi } from '@/stores/ui'
import TaskPanel from './TaskPanel.vue'

const upload = runningTask('Upload debian.iso', { kind: 'disk.upload', target: { kind: 'DataVolume', namespace: NAMESPACE, name: 'debian' }, progress: { done: 3 * 1024 ** 3, total: 8 * 1024 ** 3, unit: 'bytes', rate: 90 * 1024 ** 2 } })
const tasks = [
  logged(task('Start lab/web-1'), 'Start lab/web-1', 'TASK OK'),
  logged(task('Migrate lab/web-1', { status: 'error', message: '0/3 nodes are available: 2 Insufficient memory.' })),
  logged(task('Clone lab/web-1', { status: 'stopped' })),
  logged(task('Drain heron', { status: 'warning', target: { kind: 'Node', name: 'heron' }, user: 'grace@example.com', message: 'One machine stayed.' })),
  logged(runningTask('Snapshot lab/database')),
  logged(upload),
]

const meta = {
  title: 'Layout/TaskPanel',
  component: TaskPanel,
  parameters: { layout: 'fullscreen', app: { tasks } },
  render: () => () => h('div', { class: 'flex h-full flex-col' }, [h('main', { class: 'min-h-0 flex-1' }), h(TaskPanel)]),
} satisfies Meta<typeof TaskPanel>
export default meta
type Story = StoryObj<typeof meta>

const panel = () => screen.getByRole('region', { name: 'Tasks and cluster log' })
const row = async (name: string) => (await within(panel()).findByRole('button', { name })).closest('tr')!
const button = (name: string | RegExp) => within(panel()).getByRole('button', { name })
const viewer = (name: string) => screen.findByRole('dialog', { name: `Task viewer: ${name}` })
const closeIt = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
/** The tasks that were there are gone with the server that kept them. */
const none = { app: { tasks: [] } }

/** Every way a task can stand. Its description opens its log; so does a double-click on the line. */
export const Tasks: Story = {
  async play() {
    await expect(await row('Start lab/web-1')).toHaveTextContent('ada@virtual-machines')
    await expect(await row('Start lab/web-1')).toHaveTextContent('OK')
    await expect(await row('Migrate lab/web-1')).toHaveTextContent('Insufficient memory')
    await expect(await row('Clone lab/web-1')).toHaveTextContent('stopped')
    await expect(await row('Drain heron')).toHaveTextContent('grace@example.com')
    await expect(await row('Upload debian.iso')).toHaveTextContent('37%')
    await expect(button(/^Tasks/)).toHaveTextContent('2 running')
    await userEvent.click(button('Start lab/web-1'))
    await viewer('Start lab/web-1')
    await closeIt()
    // The clicks of a double-click opened it already: the line does not do so once more.
    await fireEvent.dblClick(button('Start lab/web-1'))
    await expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.dblClick((await row('Drain heron')).cells[2])
    await viewer('Drain heron')
    await closeIt()
  },
}

/** Time goes on for one that runs, and it ends by itself. */
export const Live: Story = {
  parameters: none,
  async play() {
    await expect(await within(panel()).findByText(/^No tasks yet in this session/)).toBeVisible()
    const { task: id } = startTask('vm.start', { kind: 'vm', namespace: 'lab', name: 'web-1' }, 'Start lab/web-1')
    await expect(await row('Start lab/web-1')).toHaveTextContent('running 0s')
    await waitFor(async () => expect(await row('Start lab/web-1')).toHaveTextContent(/running [12]s/), { timeout: 3000 })
    finishTask(id)
    await waitFor(async () => expect(await row('Start lab/web-1')).toHaveTextContent('OK'))
  },
}

export const Loading: Story = {
  parameters: { app: { tasks: [], gateway: { tasks: () => {} } } },
  async play() {
    await expect(await within(panel()).findByText('Loading…')).toBeVisible()
  },
}

let refuse = true
export const CouldNotLoad: Story = {
  parameters: {
    app: {
      tasks: [],
      gateway: {
        tasks: ({ emit, end }: { emit: (e: object) => void; end: (e: object) => void }) => (refuse ? end({ code: 'InternalError', status: 500, message: 'the tasks cannot be read' }) : emit({ type: 'SYNC', tasks: [task('Start lab/web-1')] })),
      },
    },
  },
  beforeEach: () => void (refuse = true),
  async play() {
    await expect(await within(panel()).findByText('Could not load the tasks')).toBeVisible()
    refuse = false
    await userEvent.click(button('Try again'))
    await row('Start lab/web-1')
  },
}

const openLog = async () => userEvent.click(button('Cluster log'))

/** What Kubernetes says about machines, and about nothing else. */
export const ClusterLog: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        event('scheduled', { kind: 'Pod', name: 'virt-launcher-web-1-x7k2p', namespace: NAMESPACE }, { reason: 'Scheduled', lastTimestamp: null, eventTime: '2026-01-02T03:04:05.000000Z' }),
        event('heron', { kind: 'Node', name: 'heron' }, { reason: 'NodeReady', lastTimestamp: null, eventTime: null, metadata: { creationTimestamp: null } }),
        event('website', { kind: 'Pod', name: 'website-1', namespace: 'default' }, { reason: 'Pulled' }),
      ],
    },
  },
  async play() {
    await openLog()
    const log = await within(panel()).findByRole('region', { name: 'Cluster log' })
    await expect(await within(log).findByText('FailedCreate')).toBeVisible()
    await expect(within(log).getByText('Scheduled')).toBeInTheDocument()
    await expect(within(log).getByText('NodeReady').closest('tr')).toHaveTextContent('Node heron')
    await expect(within(log).queryByText('Pulled')).toBeNull()
    theCluster().create({ apiVersion: 'v1', resource: 'events', namespace: 'lab' }, event('late', { kind: 'VirtualMachine', name: 'gpu-trial', namespace: 'lab' }, { reason: 'Rescheduled' }))
    await within(log).findByText('Rescheduled')
    await userEvent.click(button(/^Tasks/))
    await row('Start lab/web-1')
  },
}

export const EmptyClusterLog: Story = {
  parameters: { app: { objects: () => [] } },
  async play() {
    await openLog()
    await expect(await within(panel()).findByText('No recent events')).toBeVisible()
  },
}

export const ClusterLogLoading: Story = {
  parameters: { app: { gateway: { 'watch events': () => {} } } },
  async play() {
    await openLog()
    await expect(await within(panel()).findByText('Loading…')).toBeVisible()
  },
}

/** Allowed in some namespaces only: those are read, one by one. */
export const OneNamespaceAtATime: Story = {
  parameters: { app: { gateway: { 'access.review': ({ params }: any) => params.checks.map((check: any) => ({ allowed: check.resource !== 'events' })) } } },
  async play() {
    await openLog()
    await within(panel()).findByText('FailedCreate')
    await expect(calls('watch').filter((p) => p.resource === 'events').map((p) => p.namespace)).toEqual(['cdi', 'default', 'kubevirt', 'lab', NAMESPACE])
  },
}

export const NoPermission: Story = {
  parameters: { app: { denied: ['list events'] } },
  async play() {
    await openLog()
    await expect(await within(panel()).findByText('You may not see the cluster log')).toBeVisible()
    const before = calls('watch').length
    await userEvent.click(button('Try again'))
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before))
  },
}

export const Folded: Story = {
  parameters: { app: { ui: { taskPanelOpen: false } } },
  async play() {
    await expect(within(panel()).queryByRole('table')).toBeNull()
    await userEvent.click(button('Expand the task panel'))
    await row('Start lab/web-1')
    await userEvent.click(button('Collapse the task panel'))
    await expect(within(panel()).queryByRole('table')).toBeNull()
    // Choosing what to see opens it too.
    await userEvent.click(button(/^Tasks/))
    await row('Start lab/web-1')
  },
}

/** By keyboard here. The height is kept, and never more than leaves room for the page. */
export const Height: Story = {
  async play() {
    const handle = within(panel()).getByRole('separator', { name: 'Height of the task panel' })
    handle.focus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    await expect(useUi().taskPanelHeight).toBe(232)
    await userEvent.keyboard('{End}')
    await expect(panel().offsetHeight).toBeLessThanOrEqual(window.innerHeight * 0.7 + 1)
    window.dispatchEvent(new Event('resize'))
    await expect(handle).toHaveAttribute('aria-valuemax', String(Math.round(window.innerHeight * 0.7)))
  },
}

export const Phone: Story = {
  globals: PHONE,
  parameters: { app: { ui: { taskPanelOpen: true }, tasks: [logged(task(`Start ${'a-very-long-machine-name-'.repeat(4)}`, { status: 'error', message: 'A long story of what went wrong. '.repeat(5) })), ...tasks] } },
  async play() {
    await userEvent.click(button(/^Start a-very/))
    await screen.findByRole('dialog')
    await closeIt()
  },
}
