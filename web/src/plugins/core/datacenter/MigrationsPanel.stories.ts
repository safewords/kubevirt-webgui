import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { address, broken, closeDialog, migration, migrations, policy, press, says, screenOf, without } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { ago, HOUR, usualObjects } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster } from '@/test/gateway'
import MigrationsPanel from './MigrationsPanel.vue'

const MIGRATIONS = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachineinstancemigrations' }
const policies = () => [
  policy('slow-lane', { spec: { bandwidthPerMigration: '64Mi', completionTimeoutPerGiB: 800, allowAutoConverge: true, allowPostCopy: false, selectors: { namespaceSelector: { team: 'web' }, virtualMachineInstanceSelector: { size: 'large' } } } }),
  policy('everything-else', { spec: {} }),
  policy('fast-lane', { spec: { allowAutoConverge: false, allowPostCopy: true, selectors: { namespaceSelector: { team: 'db' } } } }),
]
const objects = () => [...usualObjects(), ...migrations(), ...policies()]

const meta = {
  title: 'Datacenter/MigrationsPanel',
  component: MigrationsPanel,
  render: screenOf(MigrationsPanel),
  parameters: { layout: 'fullscreen', app: { objects, gateway: { 'vm.migrate.cancel': ({ params, cluster }: any) => (cluster.delete({ ...MIGRATIONS, namespace: params.namespace, name: params.migration }), { ok: true }) } } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('1 in progress')).toBeVisible()
    await expect(canvas.getByText(/The target pod could not be scheduled/)).toBeVisible()
    // It failed after thirty seconds, hours ago: its duration does not go on.
    await expect(within(canvas.getByRole('button', { name: /windows-lab/ }).closest('tr')!).getByText('30s')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: /database/ }))
    await waitFor(() => expect(address()).toBe('/n/vm/virtual-machines/database'))
  },
}

export const Stop: Story = {
  async play({ canvas }) {
    await press('Stop migrating web-1')
    const dialog = within(await screen.findByRole('dialog', { name: 'Stop migrating web-1' }))
    await expect(dialog.getByText(/The VM keeps running where it is now, on heron/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(calls('vm.migrate.cancel')).toHaveLength(0)
    await press('Stop migrating web-1')
    await press('Stop migration')
    await waitFor(() => expect(calls('vm.migrate.cancel')).toEqual([{ namespace: 'virtual-machines', migration: 'kubevirt-migrate-1' }]))
    await expect(await canvas.findByText('0 in progress')).toBeVisible()
  },
}

/** Only what is over: a phase this version does not know is a migration still under way. */
export const RemoveFinished: Story = {
  parameters: { app: { objects: () => [...objects(), migration('kubevirt-migrate-4', 'build-runner', 'SwitchingOver'), migration('kubevirt-migrate-5', 'gpu-trial', undefined, {}, 'lab')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('3 in progress')).toBeVisible()
    await press('Stop migrating build-runner')
    await expect(await screen.findByText(/on its current node\./)).toBeVisible()
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await press('Remove finished')
    await expect(await screen.findByText(/Delete the 2 records of finished migrations/)).toBeVisible()
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(calls('resource.delete')).toHaveLength(0)
    await press('Remove finished')
    await press('Remove records')
    await says('Finished migrations removed')
    await expect(theCluster().list(MIGRATIONS).map((m) => m.metadata.name).sort()).toEqual(['kubevirt-migrate-1', 'kubevirt-migrate-4', 'kubevirt-migrate-5'])
  },
}

/** One already gone is fine; one that is refused does not keep the others. */
export const RemovingSomeFails: Story = {
  parameters: {
    app: {
      objects: () => [...objects(), migration('kubevirt-migrate-6', 'database', 'Succeeded', { metadata: { creationTimestamp: ago(9 * HOUR) } })],
      gateway: {
        'resource.delete': ({ params, cluster }: any) => {
          if (params.name === 'kubevirt-migrate-2') throw { code: 'NotFound', status: 404, message: 'not found' }
          if (params.name === 'kubevirt-migrate-3') throw { code: 'InternalError', status: 500, message: 'admission webhook did not answer' }
          return cluster.delete(params)
        },
      },
    },
  },
  async play({ canvas }) {
    await canvas.findByText('1 in progress')
    await press('Remove finished')
    await press('Remove records')
    await says('1 record could not be removed')
    await expect(screen.getByText('admission webhook did not answer')).toBeVisible()
    await expect(theCluster().list(MIGRATIONS).map((m) => m.metadata.name)).not.toContain('kubevirt-migrate-6')
  },
}

export const Policies: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('everything')).toBeVisible()
    await press('Edit slow-lane')
    await expect(await screen.findByRole('dialog', { name: 'Migration policy slow-lane' })).toBeVisible()
    await closeDialog()
    await press('Create policy')
    await expect(await screen.findByRole('dialog', { name: 'Create migration policy' })).toBeVisible()
    await closeDialog()
    await press('Delete slow-lane')
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await press('Delete slow-lane')
    await press('Delete policy')
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Delete slow-lane' })).toBeNull())
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No migrations\./)).toBeVisible()
    await expect(await canvas.findByText(/^No migration policies\./)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Remove finished' })).toBeDisabled()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstancemigrations': never, 'watch migrationpolicies': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).toHaveLength(2)
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch virtualmachineinstancemigrations': broken, 'watch migrationpolicies': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the migrations')).toBeVisible()
    await expect(await canvas.findByText('Could not load the migration policies')).toBeVisible()
  },
}
export const StoppingFails: Story = {
  parameters: { app: { gateway: { 'vm.migrate.cancel': fail(409, 'Conflict', 'the migration has already finished') } } },
  async play({ canvas }) {
    await press('Stop migrating web-1')
    await press('Stop migration')
    await says('the migration has already finished')
  },
}

/** Looking only: nothing here can be changed, and it says so. */
export const LookingOnly: Story = {
  parameters: { app: { denied: ['delete *', 'create *', 'update *'] } },
  async play({ canvas }) {
    const stop = await canvas.findByRole('button', { name: 'Stop migrating web-1' })
    await waitFor(() => expect(stop).toHaveAttribute('title', 'You may not stop migrations here'))
    await expect(stop).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Remove finished' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Delete slow-lane' })).toBeDisabled()
    await press('View slow-lane')
    await screen.findByRole('dialog', { name: 'Migration policy slow-lane' })
    await expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    await closeDialog()
  },
}
/** An older KubeVirt has no policies, and Kubernetes alone no migrations. */
export const NotServed: Story = {
  parameters: { app: { objects: () => without('KubeVirt'), gateway: { 'cluster.discovery': () => discoveryWithout('kubevirt.io', 'migrations.kubevirt.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No migrations\./)).toBeVisible()
    await expect(canvas.queryByText('Migration policies')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
