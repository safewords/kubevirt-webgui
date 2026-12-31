import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { event, usualObjects } from '@/test/fixtures/objects'
import { nodeEvents } from '@/test/fixtures/nodes'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import NodeEvents from './NodeEvents.vue'

const meta = {
  title: 'Node/NodeEvents',
  component: NodeEvents as never,
  render: panel(NodeEvents, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen', app: { objects: () => [...usualObjects(), ...nodeEvents()] } },
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>

export const Default: Story = {
  async play({ canvas }) {
    await expect(await row(canvas, /Node\/default\/heron|Node\/heron.*Rebooted/)).toBeVisible()
    await expect(within(await row(canvas, /importer/)).getByText('31')).toBeVisible()
    await expect(canvas.queryByText(/kestrel/)).toBeNull()
    await expect(await row(canvas, /web-1/)).toBeVisible()
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Include guests on this node' }))
    await waitFor(() => expect(canvas.queryByRole('row', { name: /web-1/ })).toBeNull())
  },
}

/** Before the server has said whose events this person may list. */
export const PermissionsUnknown: Story = {
  parameters: { app: { gateway: { 'access.review': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

/** Without the right to list everywhere, the namespaces they can reach are read one by one. */
export const OwnNamespacesOnly: Story = {
  parameters: { app: { gateway: { 'access.review': ({ params }: any) => params.checks.map((c: any) => ({ allowed: c.resource !== 'events' || !!c.namespace })) } } },
  async play({ canvas }) {
    await expect(await row(canvas, /web-1/)).toBeVisible()
    await expect(calls('watch').filter((c) => c.resource === 'events').every((c) => c.namespace)).toBe(true)
  },
}

/** An event may leave out nearly everything. */
export const BareEvent: Story = {
  parameters: { app: { objects: () => [...usualObjects(), { ...event('bare', { kind: 'Node', name: 'heron' }), metadata: { name: 'bare', namespace: 'default', uid: 'bare' }, involvedObject: undefined, source: undefined, reportingInstance: 'heron', lastTimestamp: undefined, firstTimestamp: undefined, count: undefined, reason: 'Odd' }] } },
  async play({ canvas }) {
    const odd = await row(canvas, /Odd/)
    await expect(odd).not.toHaveTextContent('undefined')
    await expect(odd).not.toHaveTextContent('— ago')
    await expect(odd.querySelectorAll('td')[0]).toHaveTextContent(/^—$/)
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

export const Empty: Story = {
  args: { on: { kind: 'node', name: 'plover' } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/No recent events for this node/)).toBeVisible()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
