import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { limitRange, namespaceObjects, quota } from '@/test/fixtures/namespaces'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import NamespaceQuotas from './NamespaceQuotas.vue'

const meta = {
  title: 'Namespace/NamespaceQuotas',
  component: NamespaceQuotas as never,
  render: panel(NamespaceQuotas, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: namespaceObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

/** The table's rows by resource: used, limit, usage. */
const usage = async (canvas: any, name = 'team-quota') => {
  const rows = within(await canvas.findByRole('region', { name: `Usage of ${name}` })).getAllByRole('row').slice(1) as HTMLTableRowElement[]
  return Object.fromEntries(rows.map(({ cells }) => [cells[0].textContent, [1, 2, 3].map((i) => cells[i].textContent)]))
}

export const Default: Story = {
  async play({ canvas }) {
    await expect(await usage(canvas)).toEqual({
      'count/virtualmachines.kubevirt.io': ['3', '3', '100%'],
      'limits.cpu': ['0', '0', 'none allowed'],
      'requests.cpu': ['4', '16', '25%'],
      'requests.memory': ['52.0 GiB', '64.0 GiB', '81%'],
      'requests.storage': ['120.0 GiB', '1.0 TiB', '12%'],
    })
    const limits = within(await canvas.findByRole('region', { name: 'Limits of defaults' }))
    await expect(limits.getByRole('row', { name: 'Container memory — 64Gi — 4Gi —' })).toBeVisible()
    await expect(limits.getByRole('row', { name: 'Container cpu — — 100m 2 20' })).toBeVisible()
    await expect(limits.getByRole('row', { name: 'PersistentVolumeClaim storage 1Gi 500Gi — — —' })).toBeVisible()
  },
}

export const AddEditAndRemove: Story = {
  async play({ canvas }) {
    const add = await canvas.findByRole('button', { name: 'Add quota' })
    await waitFor(() => expect(add).toBeEnabled())
    await userEvent.click(add)
    await userEvent.click(within(await screen.findByRole('dialog', { name: `Add quota to ${NAMESPACE}` })).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Edit team-quota' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Edit quota team-quota' })).getByRole('button', { name: 'Cancel' }))
    const remove = canvas.getByRole('button', { name: 'Remove team-quota' })
    await userEvent.click(remove)
    const question = () => screen.findByRole('dialog', { name: 'Remove quota' })
    await expect(within(await question()).getByText(/Remove the quota team-quota from virtual-machines\?/)).toBeVisible()
    await userEvent.click(within(await question()).getByRole('button', { name: 'Cancel' }))
    await expect(calls('resource.delete')).toEqual([])
    await userEvent.click(remove)
    await userEvent.click(within(await question()).getByRole('button', { name: 'Remove' }))
    await expect(await canvas.findByText(/^No quotas: this namespace may use/)).toBeVisible()
    await expect(calls('resource.delete')).toEqual([{ apiVersion: 'v1', resource: 'resourcequotas', namespace: NAMESPACE, name: 'team-quota' }])
  },
}

/** Sizes read as sizes and numbers of things as numbers, whatever is in their names. */
export const SizesAndCounts: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        quota(
          'mixed',
          {
            'count/volumesnapshots.snapshot.storage.k8s.io': '20',
            'fast.storageclass.storage.k8s.io/persistentvolumeclaims': '8',
            'fast.storageclass.storage.k8s.io/requests.storage': '2Ti',
            'hugepages-2Mi': '4Gi',
            'limits.ephemeral-storage': '10Gi',
            memory: '8Gi',
          },
          { memory: '7680Mi', 'fast.storageclass.storage.k8s.io/persistentvolumeclaims': '7' },
        ),
      ],
    },
  },
  async play({ canvas }) {
    await expect(await usage(canvas, 'mixed')).toEqual({
      'count/volumesnapshots.snapshot.storage.k8s.io': ['0', '20', '0%'],
      'fast.storageclass.storage.k8s.io/persistentvolumeclaims': ['7', '8', '88%'],
      'fast.storageclass.storage.k8s.io/requests.storage': ['0 B', '2.0 TiB', '0%'],
      'hugepages-2Mi': ['0 B', '4.0 GiB', '0%'],
      'limits.ephemeral-storage': ['0 B', '10.0 GiB', '0%'],
      memory: ['7.5 GiB', '8.0 GiB', '94%'],
    })
  },
}

/** Just made: the controller has not counted yet, one only counts some pods, and one limits nothing. */
export const NotCountedYet: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        quota('fresh', { pods: '10' }, {}, { spec: { scopes: ['NotTerminating'] }, status: null }),
        quota('nothing', {}, {}, { spec: { hard: null }, status: null }),
        { ...limitRange('unlimited', []), spec: {} },
      ],
    },
  },
  async play({ canvas }) {
    await expect(await usage(canvas, 'fresh')).toEqual({ pods: ['0', '10', '0%'] })
    await expect(canvas.getByText('scopes: NotTerminating')).toBeVisible()
    await expect(await usage(canvas, 'nothing')).toEqual({})
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No quotas: this namespace may use/)).toBeVisible()
    await expect(await canvas.findByText(/^No limit ranges/)).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch resourcequotas': never, 'watch limitranges': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading the quotas…')).toBeVisible()
    await expect(canvas.getByText('Loading the limit ranges…')).toBeVisible()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create resourcequotas', 'patch resourcequotas', 'delete resourcequotas'] } },
  async play({ canvas }) {
    await usage(canvas)
    for (const name of ['Add quota', 'Edit team-quota', 'Remove team-quota']) await expect(canvas.getByRole('button', { name })).toBeDisabled()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list resourcequotas', 'list limitranges'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the quotas')).toBeVisible()
    await expect(await canvas.findByText('You may not see the limit ranges')).toBeVisible()
    const before = calls('watch').length
    for (const again of canvas.getAllByRole('button', { name: 'Try again' })) await userEvent.click(again)
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before + 1))
  },
}

export const LongName: Story = {
  parameters: { app: { objects: () => [quota('a-quota-whose-name-uses-all-of-the-sixty-three-letters-allowed-', { 'count/virtualmachineinstancemigrations.kubevirt.io': '5' }, {}, { spec: { scopes: ['NotTerminating', 'NotBestEffort'] } }), ...usualObjects()] } },
  globals: { viewport: { value: 'phone320' } },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
