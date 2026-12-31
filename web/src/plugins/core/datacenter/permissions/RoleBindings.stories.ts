import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { broken, closeDialog, press, roleBinding, thing } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { user } from '@/test/fixtures/session'
import { usualObjects } from '@/test/fixtures/objects'
import { calls, never } from '@/test/gateway'
import RoleBindings from './RoleBindings.vue'

const ada = { kind: 'ServiceAccount', name: 'ada', namespace: 'virtual-machines' }
const bindings = () => [
  roleBinding('operators', 'kubevirt.io:edit', [{ kind: 'Group', name: 'vm-operators' }, { kind: 'User', name: 'grace@example.com' }], 'lab'),
  roleBinding('ada-admin', 'admin', [ada], 'virtual-machines'),
  { ...roleBinding('nobody', 'kubevirt.io:view', [], 'lab'), subjects: undefined },
  roleBinding('readers', 'pod-reader', [{ kind: 'User', name: 'linus@example.com' }], 'lab', 'Role'),
  roleBinding('cluster-admins', 'cluster-admin', [{ kind: 'User', name: 'grace@example.com' }]),
  roleBinding('system:controller:node', 'system:controller:node-controller', [{ kind: 'ServiceAccount', name: 'node-controller', namespace: 'kube-system' }]),
]

const meta = {
  title: 'Datacenter/Permissions/RoleBindings',
  component: RoleBindings,
  args: { namespaces: ['lab', 'virtual-machines'], initial: 'virtual-machines' },
  parameters: { layout: 'fullscreen', app: { objects: () => [...usualObjects(), ...bindings(), thing('rbac.authorization.k8s.io/v1', 'ClusterRole', 'vm-operator', undefined)] } },
} satisfies Meta<typeof RoleBindings>
export default meta
type Story = StoryObj<typeof meta>

const removals = () => calls('resource.delete').map((p) => [p.resource, p.namespace, p.name])

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('vm-operators')).toBeVisible()
    await expect(await canvas.findByRole('button', { name: /^cluster-wide/ })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Age' }))
    await press('YAML of cluster-admins')
    await expect(await screen.findByRole('dialog', { name: 'ClusterRoleBinding cluster-admins' })).toBeVisible()
    await closeDialog()
    // Roles that have nothing to do with machines, and the system's own, are one choice away.
    await expect(canvas.queryByText('pod-reader')).toBeNull()
    await userEvent.selectOptions(canvas.getByLabelText('Which roles'), 'All roles')
    await expect(await canvas.findByText('pod-reader')).toBeVisible()
    await userEvent.click(canvas.getByLabelText('Hide system'))
    await expect(await canvas.findByText('system:controller:node-controller')).toBeVisible()
    await userEvent.click(canvas.getByLabelText('Cluster-wide'))
    await waitFor(() => expect(canvas.queryByText('system:controller:node-controller')).toBeNull())
    await press('YAML of operators')
    await expect(await screen.findByRole('dialog', { name: /operators/ })).toBeVisible()
    await closeDialog()
    await userEvent.click(canvas.getByRole('button', { name: /, operators$/ }))
    await expect(await screen.findByRole('dialog', { name: /operators/ })).toBeVisible()
    await closeDialog()
  },
}

/** It names who loses what and where. */
export const Remove: Story = {
  async play({ canvas }) {
    await press('Remove operators')
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove kubevirt.io:edit in lab' }))
    await expect(dialog.getByText('Group vm-operators, User grace@example.com can no longer do what kubevirt.io:edit allows in lab. The binding operators is deleted.')).toBeVisible()
    await expect(dialog.queryByRole('textbox')).toBeNull()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(removals()).toEqual([])
    await press('Remove operators')
    await press('Remove permission')
    await waitFor(() => expect(canvas.queryByText('vm-operators')).toBeNull())
    await expect(removals()).toEqual([['rolebindings', 'lab', 'operators']])
    await press('Remove nobody')
    await expect(await screen.findByText(/^nobody can no longer do/)).toBeVisible()
    await press('Cancel')
  },
}
/** Removing your own access can lock you out: it says so, and wants the name typed. */
export const RemoveOwn: Story = {
  async play({ canvas }) {
    await press('Remove ada-admin')
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove admin in virtual-machines' }))
    await expect(dialog.getByText(/This is your own access\./)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Remove permission' })).toBeDisabled()
    await userEvent.type(dialog.getByLabelText('Type ada-admin to confirm'), 'ada-admin')
    await press('Remove permission')
    await waitFor(() => expect(removals()).toEqual([['rolebindings', 'virtual-machines', 'ada-admin']]))
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Remove ada-admin' })).toBeNull())
  },
}
export const RemoveAdmins: Story = {
  async play() {
    await press('Remove cluster-admins')
    await expect(await screen.findByRole('dialog', { name: 'Remove cluster-admin in the whole cluster' })).toBeVisible()
    await expect(screen.getByText(/It is full control of the cluster\./)).toBeVisible()
    await userEvent.type(screen.getByLabelText('Type cluster-admins to confirm'), 'cluster-admins')
    await press('Remove permission')
    await waitFor(() => expect(removals()).toEqual([['clusterrolebindings', undefined, 'cluster-admins']]))
  },
}

export const Add: Story = {
  async play({ canvas }) {
    await press('Add permission')
    const dialog = within(await screen.findByRole('dialog', { name: 'Add permission' }))
    await expect(dialog.getByLabelText('Namespace')).toHaveValue('virtual-machines')
    await userEvent.type(dialog.getByLabelText('User name*'), 'alan@example.com')
    await userEvent.click(dialog.getByRole('button', { name: 'Add permission' }))
    await expect(await canvas.findByText('alan@example.com')).toBeVisible()
  },
}

/** They see no cluster-wide bindings, and may change none. */
export const LimitedView: Story = {
  parameters: { app: { denied: ['list clusterrolebindings', 'create rolebindings', 'delete *'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the cluster-wide role bindings')).toBeVisible()
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Add permission' })).toHaveAttribute('title', 'You may not add permissions'))
    await userEvent.click(canvas.getByLabelText('Cluster-wide'))
    await waitFor(() => expect(canvas.queryByText('You may not see the cluster-wide role bindings')).toBeNull())
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch rolebindings': broken, 'watch clusterrolebindings': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the role bindings')).toBeVisible()
    await expect(await canvas.findByText('Could not load the cluster-wide role bindings')).toBeVisible()
    await expect(canvas.getByText('Not known')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Add permission' })).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch rolebindings': never } } },
}
export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No role bindings you can see')).toBeVisible()
  },
}
/** There are some, and the choices above hide them. */
export const AllHidden: Story = {
  parameters: { app: { objects: () => [...usualObjects(), bindings()[3]] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No role bindings match these choices')).toBeVisible()
  },
}
export const LongNames: Story = {
  parameters: { app: { objects: () => [...usualObjects(), roleBinding('kubevirt-io-admin-the-platform-and-virtualization-engineering-group-x7f2', 'kubevirt.io:admin', [{ kind: 'Group', name: 'oidc:/engineering/platform/virtualization/operators-with-a-long-group-name' }, { kind: 'User', name: user.username }], 'virtual-machines')] } },
}
/** A cluster that does not use RBAC. */
export const NotServed: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('rbac.authorization.k8s.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No role bindings you can see')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
