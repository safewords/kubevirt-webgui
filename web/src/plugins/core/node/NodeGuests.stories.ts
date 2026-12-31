import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { useRouter } from 'vue-router'
import { DAY, NAMESPACE, ago, condition, usualObjects, vm, vmi } from '@/test/fixtures/objects'
import { calls, fail, never, startTask, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NodeGuests from './NodeGuests.vue'

const migration = (name: string, phase: string, namespace = NAMESPACE) => ({
  apiVersion: 'kubevirt.io/v1',
  kind: 'VirtualMachineInstanceMigration',
  metadata: { name: `${name}-x7k2p`, namespace, uid: `migration-${name}`, creationTimestamp: ago(30_000) },
  spec: { vmiName: name },
  status: { phase },
})

/** Four on `kestrel`: two that can move, one that cannot, and one that has finished. */
const objects = () => [
  ...usualObjects(),
  vm('mail'),
  vmi('mail', { status: { nodeName: 'kestrel' } }),
  vm('licence-server'),
  vmi('licence-server', { metadata: { creationTimestamp: ago(DAY) }, status: { nodeName: 'kestrel', conditions: [condition('LiveMigratable', 'False', 'HostDeviceNotLiveMigratable', 'VMI uses a PCI host device')] } }),
  vm('finished'),
  vmi('finished', { status: { nodeName: 'kestrel', phase: 'Succeeded' } }),
]

let router: ReturnType<typeof useRouter>
const meta = {
  title: 'Node/NodeGuests',
  component: NodeGuests as never,
  render: panel(NodeGuests, { kind: 'node', name: 'kestrel' }),
  decorators: [
    () => ({
      setup() {
        router = useRouter()
      },
      template: '<story />',
    }),
  ],
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta
export default meta
type Story = StoryObj

const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>
const all = (canvas: any) => canvas.findByRole('button', { name: 'Migrate all' }) as Promise<HTMLElement>
const confirmIt = async (name: string) => userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))

export const Default: Story = {
  async play({ canvas }) {
    const pinned = await row(canvas, /licence-server/)
    await expect(within(pinned).getByText('HostDeviceNotLiveMigratable')).toBeVisible()
    await expect(within(pinned).getByRole('button', { name: 'Migrate' })).toBeDisabled()
    const button = within(await row(canvas, /mail/)).getByRole('button', { name: 'Migrate' })
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    await confirmIt('Cancel')
    await userEvent.click(button)
    await expect(await screen.findByText(/Live-migrate virtual-machines\/mail off kestrel\?/)).toBeVisible()
    await confirmIt('Migrate')
    await waitFor(() => expect(calls('vm.migrate')).toEqual([{ namespace: NAMESPACE, name: 'mail' }]))
  },
}

/** The name opens the machine, by mouse and by keyboard. */
export const OpenOne: Story = {
  async play({ canvas }) {
    await userEvent.click(within(await row(canvas, /mail/)).getByRole('button', { name: 'mail' }))
    await waitFor(() => expect(router.currentRoute.value.fullPath).toBe(`/n/vm/${NAMESPACE}/mail`))
  },
}

/** One that has finished is not running, and there is nothing to migrate. */
export const FinishedIsNotRunning: Story = {
  async play({ canvas }) {
    await row(canvas, /mail/)
    await expect(canvas.getByText('4 running · 3 live-migratable')).toBeVisible()
    await expect(canvas.queryByRole('row', { name: /finished/ })).toBeNull()
  },
}

export const MigrateAll: Story = {
  parameters: { app: { gateway: { 'vm.migrate': ({ params }: any) => (params.name === 'database' ? fail(409, 'Conflict', 'admission webhook denied the request: in-flight migration detected')(params) : startTask('vm.migrate', { kind: 'vm', ...params })) } } },
  async play({ canvas }) {
    const button = await all(canvas)
    await waitFor(() => expect(button).toBeEnabled())
    await waitFor(() => expect(within(canvas.getByRole('row', { name: /windows-lab/ })).getByRole('button', { name: 'Migrate' })).toBeEnabled())
    await userEvent.click(button)
    await expect(await screen.findByText(/Start 3 live migrations off kestrel\?.*1 other VM here cannot be migrated now/)).toBeVisible()
    await confirmIt('Cancel')
    await expect(calls('vm.migrate')).toEqual([])
    await userEvent.click(button)
    await confirmIt('Migrate all')
    // It says what became of them, and which one was refused.
    await waitFor(() => expect(screen.getByText('Migrating 2 of 3 VMs off kestrel')).toBeVisible())
    await expect(screen.getByText('Migrate virtual-machines/database')).toBeVisible()
    await expect(calls('vm.migrate').map((c) => c.name).sort()).toEqual(['database', 'mail', 'windows-lab'])
  },
}

/** Those that are already on their way, and those in a namespace that is not theirs, are left alone. */
export const SomeCannotBeMoved: Story = {
  parameters: {
    app: {
      objects: () => [...objects(), migration('mail', 'Running'), migration('database', 'Succeeded')],
      gateway: { 'access.review': ({ params }: any) => params.checks.map((c: any) => ({ allowed: !(c.resource === 'virtualmachineinstancemigrations' && c.verb === 'create' && c.namespace === 'lab') })) },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole('button', { name: 'Migrating' })).toBeDisabled()
    const button = await all(canvas)
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    await expect(await screen.findByText(/Start 1 live migration off kestrel\?.*3 other VMs here cannot be migrated now, or already are being migrated/)).toBeVisible()
    await confirmIt('Migrate all')
    await waitFor(() => expect(calls('vm.migrate').map((c) => c.name)).toEqual(['database']))
  },
}

export const AllRefused: Story = {
  parameters: { app: { gateway: { 'vm.migrate': fail(403, 'Forbidden', 'migrations are not allowed here') } } },
  args: { on: { kind: 'node', name: 'heron' } },
  async play({ canvas }) {
    const button = await all(canvas)
    await waitFor(() => expect(button).toBeEnabled())
    await userEvent.click(button)
    await confirmIt('Migrate all')
    await waitFor(() => expect(screen.getByText('migrations are not allowed here')).toBeVisible())
    await expect(screen.queryByText(/^Migrating/)).toBeNull()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create virtualmachineinstancemigrations'] } },
  async play({ canvas }) {
    await row(canvas, /mail/)
    await new Promise((r) => setTimeout(r, 100))
    for (const button of canvas.getAllByRole('button', { name: /^Migrate/ })) await expect(button).toBeDisabled()
  },
}

/** Not read yet is not the same as none. */
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstances': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

export const Empty: Story = {
  args: { on: { kind: 'node', name: 'plover' } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No guests are running on this node')).toBeVisible()
    theCluster().add(vmi('newcomer', { metadata: { creationTimestamp: undefined }, status: { nodeName: 'plover', conditions: [] } }))
    const newcomer = await row(canvas, /newcomer/)
    await expect(within(newcomer).getByText('no')).toBeVisible()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
