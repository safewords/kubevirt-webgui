import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { DAY, HOUR, NAMESPACE, ago, condition, namespace, pvc, stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NamespaceSummary from './NamespaceSummary.vue'

const meta = {
  title: 'Namespace/NamespaceSummary',
  component: NamespaceSummary as never,
  render: panel(NamespaceSummary, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const card = (canvas: any, title: string) => canvas.getByText(title, { selector: '.card .text-fg-muted' }).closest('.card')
const table = (canvas: any, name: string) => within(canvas.getByRole('region', { name }))
const names = (canvas: any, name: string) => table(canvas, name).getAllByRole('row').slice(1).map((row) => (row as HTMLTableRowElement).cells[0].textContent)
const without = (kind: string, name: string) => usualObjects().filter((o) => o.kind !== kind || o.metadata.name !== name)

export const Default: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(card(canvas, 'Virtual machines')).toHaveTextContent('32 running · 1 not running'))
    await expect(card(canvas, 'vCPU')).toHaveTextContent('64 allocated to running guests')
    await expect(card(canvas, 'Memory')).toHaveTextContent('12.0 GiB8.0 GiB allocated')
    await waitFor(() => expect(card(canvas, 'Disk capacity')).toHaveTextContent('120.0 GiB3 persistent volume claims'))
    await userEvent.click(table(canvas, 'Virtual machines').getByRole('button', { name: 'web-1' }))
    await userEvent.click(table(canvas, 'Persistent volume claims').getByRole('button', { name: 'database-root' }))
  },
}

/** A claim that is still waiting has no capacity yet, so what it asked for counts. */
export const OneDisk: Story = {
  args: { on: { kind: 'namespace', name: 'default' } },
  parameters: { app: { objects: () => [...usualObjects(), pvc('waiting', { spec: { volumeMode: null, accessModes: null, storageClassName: null }, status: { phase: 'Pending', capacity: null } }, 'default')] } },
  async play({ canvas }) {
    await waitFor(() => expect(card(canvas, 'Disk capacity')).toHaveTextContent('40.0 GiB1 persistent volume claim'))
    await expect(table(canvas, 'Persistent volume claims').getByText('Filesystem')).toBeVisible()
    await expect(await canvas.findByText('No virtual machines in this namespace')).toBeVisible()
  },
}

export const Empty: Story = {
  args: { on: { kind: 'namespace', name: 'default' } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No virtual machines in this namespace')).toBeVisible()
    await expect(canvas.getByText('No disks in this namespace')).toBeVisible()
  },
}

/** Nothing here is known yet, so nothing here is zero. */
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch virtualmachines': never } } },
  async play({ canvas }) {
    await waitFor(() => expect(card(canvas, 'Virtual machines')).toHaveTextContent('…'))
    await expect(card(canvas, 'Virtual machines')).not.toHaveTextContent('0')
    await expect(canvas.getAllByText('Loading…').length).toBeGreaterThan(0)
    await expect(canvas.queryByText('No virtual machines in this namespace')).toBeNull()
  },
}

/** Somebody deleted it: what it waits for is on the page, as the server puts it. */
export const Terminating: Story = {
  parameters: {
    app: {
      objects: () => [
        namespace(NAMESPACE, {
          metadata: { deletionTimestamp: ago(HOUR) },
          status: { phase: 'Terminating', conditions: [condition('NamespaceDeletionContentFailure', 'False', 'ContentDeleted', 'All content successfully deleted, may be waiting on finalization'), condition('NamespaceContentRemaining', 'True', 'SomeResourcesRemain', 'Some resources are remaining: virtualmachines.kubevirt.io has 1 resource instances')] },
        }),
        ...without('Namespace', NAMESPACE),
      ],
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('This namespace is being deleted')).toBeVisible()
    await expect(canvas.getByText(/virtualmachines.kubevirt.io has 1 resource/)).toBeVisible()
    await expect(canvas.queryByText(/All content successfully deleted/)).toBeNull()
  },
}

export const DeletedWhileOpen: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(card(canvas, 'Virtual machines')).toHaveTextContent('32 running'))
    await expect(canvas.queryByText('This namespace is being deleted')).toBeNull()
    theCluster().change({ apiVersion: 'v1', resource: 'namespaces', name: NAMESPACE }, { status: { phase: 'Terminating' } })
    await expect(await canvas.findByText('This namespace is being deleted')).toBeVisible()
  },
}

/** Five hours come before two days, though five is more than two. */
export const SortedByAge: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects().filter((o) => o.kind === 'Namespace'),
        ...([['weeks', 20 * DAY], ['hours', 5 * HOUR], ['days', 2 * DAY]] as const).flatMap(([name, old]) => [stoppedVm(name, { metadata: { creationTimestamp: ago(old) } }), pvc(name, { metadata: { creationTimestamp: ago(old) } })]),
      ],
    },
  },
  async play({ canvas }) {
    for (const name of ['Virtual machines', 'Persistent volume claims']) {
      await waitFor(() => expect(names(canvas, name)).toHaveLength(3))
      await userEvent.click(table(canvas, name).getByRole('button', { name: 'Age' }))
      await waitFor(() => expect(names(canvas, name)).toEqual(['hours', 'days', 'weeks']))
    }
    await expect(table(canvas, 'Virtual machines').getByRole('cell', { name: /^2d/ })).toBeVisible()
  },
}

export const LongNames: Story = {
  parameters: { app: { objects: () => [...usualObjects(), stoppedVm('a-machine-whose-name-uses-all-of-the-sixty-three-letters-allowed')] } },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
