import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { ago, condition, DAY, HOUR, MINUTE, NAMESPACE, vm, vmi } from '@/test/fixtures/objects'
import { INSTANCE, migration } from '@/test/fixtures/machines'
import { calls, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import VmMigrations from './VmMigrations.vue'

const meta = {
  title: 'Virtual machine/VmMigrations',
  component: VmMigrations as never,
  render: panel(VmMigrations, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

const button = (canvas: any, name: string) => canvas.getByRole('button', { name })
/** What may be done is known a moment after the page is there. */
const press = async (canvas: any, name: string) => {
  await waitFor(() => expect(button(canvas, name)).toBeEnabled())
  await userEvent.click(button(canvas, name))
}
const cells = async (canvas: any, name: string) => [...(await canvas.findByText(name)).closest('tr')!.cells].map((c) => c.textContent!.trim())
const moved = (start: number, end: number) => ({ sourceNode: 'heron', targetNode: 'kestrel', mode: 'PreCopy', startTimestamp: ago(start), endTimestamp: ago(end), completed: true })

export const History: Story = {
  parameters: {
    app: {
      objects: () => [
        vm('web-1'),
        vmi('web-1'),
        migration('m-ok', { status: { phase: 'Succeeded', migrationState: moved(DAY, DAY - 2 * MINUTE) } }, ago(DAY)),
        migration('m-failed', { status: { phase: 'Failed', migrationState: { ...moved(HOUR, HOUR - MINUTE), failureReason: 'the target ran out of memory' } } }, ago(HOUR)),
        migration('m-never', { status: { phase: 'Failed', phaseTransitionTimestamps: [{ phase: 'Failed', phaseTransitionTimestamp: ago(2 * HOUR - 5 * MINUTE) }] } }, ago(2 * HOUR)),
        migration('m-old', { status: { phase: 'Failed' } }, ago(3 * DAY)),
        migration('m-other', { spec: { vmiName: 'database' } }),
      ],
    },
  },
  async play({ canvas }) {
    await expect(await cells(canvas, 'm-ok')).toEqual([expect.any(String), 'Succeeded', 'heron → kestrel', '2m', 'PreCopy', 'OK', 'm-ok'])
    await expect(await cells(canvas, 'm-failed')).toEqual(expect.arrayContaining(['1m', 'the target ran out of memory']))
    // One that never got going has no end of its own, and must not seem to last until today.
    await expect(await cells(canvas, 'm-never')).toEqual(expect.arrayContaining(['? → ?', '5m']))
    await expect((await cells(canvas, 'm-old'))[3]).toBe('—')
    await expect(canvas.queryByText('m-other')).toBeNull()
    await expect(button(canvas, 'Stop migrating')).toBeDisabled()
    await press(canvas, 'Migrate')
    await expect(await screen.findByRole('dialog', { name: 'Migrate web-1' })).toBeVisible()
  },
}

export const UnderWay: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: () => [
        vm('web-1'),
        vmi('web-1', { status: { migrationState: { sourceNode: 'heron', targetNode: 'kestrel', startTimestamp: ago(MINUTE) } } }),
        migration('m-now', { status: { phase: 'Running', migrationState: { sourceNode: 'heron', targetNode: 'kestrel', startTimestamp: ago(MINUTE) } } }, ago(MINUTE)),
      ],
      gateway: {
        'vm.migrate.cancel': () => ({}),
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('Migration in progress')).toBeVisible()
    await expect(button(canvas, 'Migrate')).toBeDisabled()
    await waitFor(async () => expect((await cells(canvas, 'm-now'))[3]).toMatch(/^1m \d+s$/), { timeout: 5000 })
    await press(canvas, 'Stop migrating')
    let asked = await screen.findByRole('dialog', { name: 'Stop migrating web-1' })
    await expect(asked).toHaveTextContent('web-1 keeps running on heron')
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
    await expect(calls('vm.migrate.cancel')).toEqual([])
    await press(canvas, 'Stop migrating')
    asked = await screen.findByRole('dialog', { name: 'Stop migrating web-1' })
    await userEvent.click(within(asked).getByRole('button', { name: 'Stop migrating' }))
    await waitFor(() => expect(calls('vm.migrate.cancel')).toEqual([{ namespace: NAMESPACE, migration: 'm-now' }]))
  },
}

/** Asked for, but no node has room yet. The migration before it had failed. */
export const Waiting: Story = {
  parameters: {
    app: {
      objects: () => [vm('web-1'), vmi('web-1', { status: { migrationState: { completed: true, failed: true }, nodeName: null } }), migration('m-waiting', { status: null })],
      gateway: { 'vm.migrate.cancel': () => ({}) },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('Migration waiting to start')).toBeVisible()
    await expect(button(canvas, 'Migrate')).toBeDisabled()
    await press(canvas, 'Stop migrating')
    await expect(await screen.findByRole('dialog', { name: 'Stop migrating web-1' })).toHaveTextContent('its current node')
  },
}

export const LastOneFailed: Story = {
  parameters: { app: { objects: () => [vm('web-1'), vmi('web-1', { status: { migrationState: { completed: true, failed: true }, conditions: [condition('LiveMigratable', 'False')] } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The last migration failed')).toBeVisible()
    await expect(canvas.getByText('No reason reported')).toBeVisible()
    await expect(await canvas.findByText('KubeVirt reports this VM is not live-migratable.')).toBeVisible()
    await expect(await canvas.findByText(/has not been migrated/)).toBeVisible()
    theCluster().change(INSTANCE, { status: { migrationState: { failureReason: 'the connection broke' } } })
    await expect(await canvas.findByText('the connection broke')).toBeVisible()
  },
}

export const Paused: Story = {
  args: { on: { kind: 'vm', name: 'windows-lab', namespace: 'lab' } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Only a running VM can be migrated, and windows-lab is paused.')).toBeVisible()
    await expect(button(canvas, 'Migrate')).toBeDisabled()
  },
}

export const ReadOnly: Story = {
  parameters: { app: { denied: ['create virtualmachineinstancemigrations', 'delete virtualmachineinstancemigrations'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/has not been migrated/)).toBeVisible()
    await expect(button(canvas, 'Migrate')).toBeDisabled()
  },
}

export const NotLoaded: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstancemigrations': ({ end }: any) => end({ code: 'Forbidden', message: 'forbidden', status: 403 }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the migrations')).toBeVisible()
    await expect(canvas.queryByText(/has not been migrated/)).toBeNull()
    await userEvent.click(button(canvas, 'Try again'))
    await expect(await canvas.findByText('You may not see the migrations')).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstancemigrations': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}
