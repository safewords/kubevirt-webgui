import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect, userEvent, waitFor } from 'storybook/test'
import { ago, event, MINUTE, NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster } from '@/test/gateway'
import EventsTable from './EventsTable.vue'

const web = { kind: 'VirtualMachineInstance', name: 'web-1' }
const objects = () => [
  ...usualObjects(),
  event('web-1.old', web, { reason: 'Created', message: 'Created virtual machine pod virt-launcher-web-1-abcde', lastTimestamp: ago(40 * MINUTE) }),
  event('launcher', { kind: 'Pod', name: 'virt-launcher-web-1-abcde' }, { type: 'Warning', reason: 'FailedMount', message: `MountVolume.SetUp failed for volume "root" : rpc error: code = Internal desc = ${'rbd image is still being used by another client; '.repeat(4)}`, lastTimestamp: ago(MINUTE), count: 12 }),
  event('other', { kind: 'VirtualMachine', name: 'web-1' }, { reason: 'NotThisKind' }),
]

const meta = {
  title: 'Common/EventsTable',
  component: EventsTable,
  parameters: { app: { objects } },
  args: { namespace: NAMESPACE, objects: [{ name: 'web-1', kind: 'VirtualMachineInstance' }], prefixes: ['virt-launcher-web-1-'] },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'web-1'), h(EventsTable, args)]),
} satisfies Meta<typeof EventsTable>
export default meta
type Story = StoryObj<typeof meta>

const reasons = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('tbody td:nth-child(3)')].map((td) => td.textContent)

/** The machine's own events and its pod's, the latest first, and new ones as they happen. */
export const OfAMachine: Story = {
  async play({ canvas, canvasElement }) {
    await waitFor(() => expect(reasons(canvasElement)).toEqual(['FailedMount', 'Started', 'Created']))
    await expect(calls('watch')).toContainEqual({ apiVersion: 'v1', resource: 'events', namespace: NAMESPACE })
    await expect(canvas.getByText('12')).toBeVisible()
    theCluster().add(event('web-1.now', web, { reason: 'Migrated', lastTimestamp: ago(0) }))
    await waitFor(() => expect(reasons(canvasElement)[0]).toBe('Migrated'))
  },
}

/** By name alone, whatever its kind. */
export const AnyKind: Story = {
  args: { objects: [{ name: 'web-1' }], prefixes: undefined },
  play: ({ canvasElement }) => waitFor(() => expect(reasons(canvasElement).sort()).toEqual(['Created', 'NotThisKind', 'Started'])),
}

/** Newer events count repeats in a series and have no `lastTimestamp`; some have no time at all. */
export const NewerEvents: Story = {
  parameters: {
    app: {
      objects: () => [
        event('series', web, { reason: 'Repeated', lastTimestamp: null, count: null, eventTime: ago(50 * MINUTE), series: { count: 7, lastObservedTime: ago(2 * MINUTE) } }),
        event('once', web, { reason: 'Once', lastTimestamp: null, count: null, eventTime: ago(10 * MINUTE) }),
        event('created', web, { reason: 'OnlyCreated', lastTimestamp: null, metadata: { creationTimestamp: ago(20 * MINUTE) } }),
        { ...event('timeless', web, { reason: 'Timeless', lastTimestamp: null, metadata: { creationTimestamp: null } }), involvedObject: web },
        { ...event('about-nothing', web, { reason: 'AboutNothing' }), involvedObject: undefined },
      ],
    },
  },
  async play({ canvasElement }) {
    await waitFor(() => expect(reasons(canvasElement)).toEqual(['Repeated', 'Once', 'OnlyCreated', 'Timeless']))
    const rows = [...canvasElement.querySelectorAll('tbody tr')].map((tr) => tr.textContent)
    await expect(rows[0]).toMatch(/^2m ago.*7$/)
    await expect(rows[1]).toMatch(/^10m ago.*1$/)
    await expect(rows[3]).toMatch(/^—Normal/)
  },
}

export const Empty: Story = {
  args: { objects: [{ name: 'build-runner' }], prefixes: [] },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByText(/^No events/)).toBeVisible()),
}
export const Loading: Story = { parameters: { app: { gateway: { 'watch events': never } } }, play: ({ canvas }) => expect(canvas.getByText('Loading…')).toBeVisible() }
export const NotAllowed: Story = {
  parameters: { app: { denied: ['list events'] } },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByText('You may not see the events')).toBeVisible()),
}

let broken = true
/** What failed, why, and a way to try again. */
export const Failed: Story = {
  parameters: {
    app: {
      gateway: {
        'watch events': (asked: Parameters<ReturnType<typeof fail>>[0]) => {
          if (broken) return asked.end({ status: 500, code: 'InternalError', message: 'etcdserver: request timed out' })
          asked.emit({ type: 'SYNC', items: asked.cluster.list(asked.params) })
        },
      },
    },
  },
  beforeEach: () => void (broken = true),
  async play({ canvas, canvasElement }) {
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('Could not load the events'))
    await expect(canvas.getByText('etcdserver: request timed out')).toBeVisible()
    broken = false
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(reasons(canvasElement)).toHaveLength(3))
  },
}

/** Long messages wrap inside the table, which scrolls by itself. */
export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByText(/^MountVolume/)).toBeVisible())
    const message = canvas.getByText(/^MountVolume/)
    await expect(message.clientWidth).toBeGreaterThan(200)
  },
}
