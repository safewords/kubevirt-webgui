import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { HOUR, MINUTE, NAMESPACE, ago, event, usualObjects } from '@/test/fixtures/objects'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import NamespaceEvents from './NamespaceEvents.vue'

const web = { kind: 'VirtualMachineInstance', name: 'web-1', namespace: NAMESPACE }
const events = () => [
  event('web-1.started', web),
  event('web-1.refused', { kind: 'Pod', name: 'virt-launcher-web-1-9k2xp', namespace: NAMESPACE }, { type: 'Warning', reason: 'FailedCreate', message: 'Error creating pod: exceeded quota: team-quota, requested: requests.memory=4Gi, used: 62Gi, limited: 64Gi', count: 4, lastTimestamp: ago(MINUTE) }),
  event('old', { kind: 'PersistentVolumeClaim', name: 'web-1-root', namespace: NAMESPACE }, { reason: 'ProvisioningSucceeded', message: 'Successfully provisioned volume', lastTimestamp: ago(HOUR) }),
]

const meta = {
  title: 'Namespace/NamespaceEvents',
  component: NamespaceEvents as never,
  render: panel(NamespaceEvents, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: () => [...usualObjects().filter((o) => o.kind !== 'Event'), ...events()] } },
} satisfies Meta
export default meta
type Story = StoryObj

const column = (canvas: any, i: number) => canvas.getAllByRole('row').slice(1).map((row: HTMLTableRowElement) => row.cells[i].textContent)

export const Default: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(column(canvas, 2)).toEqual(['FailedCreate', 'Started', 'ProvisioningSucceeded']))
    await expect(column(canvas, 0)[1]).toMatch(/^5m.* ago$/)
    await expect(column(canvas, 5)).toEqual(['4', '1', '1'])
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Filter' }), 'web-1-root')
    await waitFor(() => expect(column(canvas, 3)).toEqual(['PersistentVolumeClaim/web-1-root']))
    await userEvent.clear(canvas.getByRole('searchbox', { name: 'Filter' }))
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Warnings only' }))
    await waitFor(() => expect(column(canvas, 1)).toEqual(['Warning']))
  },
}

/** Newer components count repeats in a series, and some events say next to nothing. */
export const SeriesAndBareOnes: Story = {
  parameters: {
    app: {
      objects: () => [
        ...events(),
        event('series', web, { reason: 'Repeating', count: null, firstTimestamp: null, lastTimestamp: null, eventTime: ago(5 * HOUR), series: { count: 31, lastObservedTime: ago(10_000) } }),
        event('single', web, { reason: 'Once', count: null, firstTimestamp: null, lastTimestamp: null, eventTime: ago(20 * MINUTE) }),
        event('created', web, { reason: 'OnlyCreated', lastTimestamp: null, metadata: { creationTimestamp: ago(2 * HOUR) } }),
        event('bare', web, { reason: 'Bare', lastTimestamp: null, metadata: { creationTimestamp: null }, involvedObject: null }),
      ],
    },
  },
  async play({ canvas }) {
    await waitFor(() => expect(column(canvas, 2)).toEqual(['Repeating', 'FailedCreate', 'Started', 'Once', 'ProvisioningSucceeded', 'OnlyCreated', 'Bare']))
    await expect(column(canvas, 5)[0]).toBe('31')
    await expect(column(canvas, 0)[6]).toBe('—')
    await expect(column(canvas, 3)[6]).toBe('—')
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => usualObjects().filter((o) => o.kind !== 'Event') } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No recent events/)).toBeVisible()
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Warnings only' }))
    await expect(await canvas.findByText('No recent warnings')).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch events': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list events'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the events')).toBeVisible()
    const before = calls('watch').length
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before))
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
