import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { accessRules, group, namespaceObjects, roleBinding, serviceAccount, user } from '@/test/fixtures/namespaces'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NamespacePermissions from './NamespacePermissions.vue'

const meta = {
  title: 'Namespace/NamespacePermissions',
  component: NamespacePermissions as never,
  render: panel(NamespacePermissions, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: namespaceObjects, gateway: { 'access.rules': accessRules() } } },
} satisfies Meta
export default meta
type Story = StoryObj

const BINDINGS = { apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: NAMESPACE }
const remove = async (canvas: any, name: RegExp) => within(await canvas.findByRole('row', { name })).getByRole('button', { name: 'Remove' })
const question = async () => within(await screen.findByRole('dialog', { name: 'Remove permission' }))

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /ada@example.com User kubevirt.io:edit ClusterRole operators/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /ci@lab ServiceAccount/ })).toBeVisible()
    // A ServiceAccount without a namespace is one of this one.
    await expect(canvas.getByRole('row', { name: /dashboard@virtual-machines ServiceAccount view/ })).toBeVisible()
    const add = canvas.getByRole('button', { name: 'Add permission' })
    await waitFor(() => expect(add).toBeEnabled())
    await userEvent.click(add)
    await expect(await screen.findByRole('dialog', { name: `Add permission in ${NAMESPACE}` })).toBeVisible()
  },
}

/** One of several leaves the binding; the last one takes it along. */
export const Remove: Story = {
  async play({ canvas }) {
    const platform = await remove(canvas, /platform/)
    await waitFor(() => expect(platform).toBeEnabled())
    await userEvent.click(platform)
    await expect((await question()).getByText(/Remove Group platform from the binding operators, .* 2 other subjects keep the role\./)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(theCluster().get({ ...BINDINGS, name: 'operators' }).subjects).toEqual([user('ada@example.com'), serviceAccount('ci', 'lab')]))
    await userEvent.click(await remove(canvas, /ci@lab/))
    await expect((await question()).getByText(/1 other subject keeps the role\./)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(await remove(canvas, /dashboard/))
    await expect((await question()).getByText(/Delete the binding viewers, which grants view in virtual-machines to ServiceAccount dashboard@virtual-machines\?/)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls('resource.delete')).toEqual([{ ...BINDINGS, name: 'viewers' }]))
  },
}

/** Named twice in one binding: both go, and nobody else keeps anything. */
export const NamedTwice: Story = {
  parameters: { app: { objects: () => [...usualObjects(), roleBinding('twice', 'view', [serviceAccount('ci'), serviceAccount('ci', NAMESPACE)])] } },
  async play({ canvas }) {
    await canvas.findAllByText('ci@virtual-machines')
    const [first] = canvas.getAllByRole('button', { name: 'Remove' })
    await waitFor(() => expect(first).toBeEnabled())
    await userEvent.click(first)
    await expect((await question()).getByText(/^Delete the binding twice/)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(theCluster().list(BINDINGS)).toEqual([]))
  },
}

/** Taking one of several out of a binding changes it; only the last one deletes it. */
export const MayChangeButNotDelete: Story = {
  parameters: { app: { denied: ['delete rolebindings', 'create rolebindings'] } },
  async play({ canvas }) {
    const platform = await remove(canvas, /platform/)
    await waitFor(() => expect(platform).toBeEnabled())
    await expect(await remove(canvas, /dashboard/)).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Add permission' })).toBeDisabled()
  },
}

export const YourAccess: Story = {
  async play({ canvas }) {
    await userEvent.click(await canvas.findByRole('button', { name: 'Show' }))
    const mine = within(await canvas.findByRole('region', { name: 'Your access' }))
    await expect(mine.getByRole('row', { name: 'core pods, services get, list, watch' })).toBeVisible()
    await expect(mine.queryByText(/networkpolicies/)).toBeNull()
    await expect(canvas.queryByText(/may be missing some/)).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }))
    await expect(calls('access.rules')).toEqual([{ namespace: NAMESPACE }, { namespace: NAMESPACE }])
  },
}

/** Some clusters decide with something that cannot list its rules. */
export const YourAccessIncomplete: Story = {
  parameters: { app: { gateway: { 'access.rules': accessRules(true) } } },
  async play({ canvas }) {
    await userEvent.click(await canvas.findByRole('button', { name: 'Show' }))
    await expect(await canvas.findByText(/could not work out all of your rights/)).toBeVisible()
  },
}

export const NoAccess: Story = {
  parameters: { app: { gateway: { 'access.rules': () => ({ resourceRules: [{ verbs: ['get'], apiGroups: ['*'] }], nonResourceRules: [], incomplete: false }) } } },
  async play({ canvas }) {
    await userEvent.click(await canvas.findByRole('button', { name: 'Show' }))
    await expect(await canvas.findByRole('row', { name: '* get' })).toBeVisible()
  },
}

export const YourAccessFails: Story = {
  parameters: { app: { gateway: { 'access.rules': fail(503, 'ServiceUnavailable', 'the API server is not answering') } } },
  async play({ canvas }) {
    await userEvent.click(await canvas.findByRole('button', { name: 'Show' }))
    await expect(await canvas.findByText('Could not load your access')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('access.rules')).toHaveLength(2))
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => [...usualObjects(), roleBinding('nobody', 'view', null as never)], gateway: { 'access.rules': () => ({ resourceRules: [], nonResourceRules: [], incomplete: false }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No role bindings in this namespace')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Show' }))
    await expect(await canvas.findByText(/^No rules for core/)).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch rolebindings': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list rolebindings'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the role bindings')).toBeVisible()
    const before = calls('watch').length
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before))
  },
}

export const Phone: Story = {
  parameters: { app: { objects: () => [...namespaceObjects(), roleBinding('long', 'a-cluster-role-with-a-rather-long-name', [group('a-group-whose-name-comes-from-a-directory:cn=operators,ou=teams,dc=example,dc=com')])] } },
  globals: { viewport: { value: 'phone320' } },
}
