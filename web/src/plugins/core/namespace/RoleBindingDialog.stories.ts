import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { group, serviceAccount, user } from '@/test/fixtures/namespaces'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import RoleBindingDialog from './RoleBindingDialog.vue'

const meta = {
  title: 'Namespace/RoleBindingDialog',
  component: RoleBindingDialog as never,
  render: dialog(RoleBindingDialog),
  args: { namespace: NAMESPACE },
} satisfies Meta
export default meta
type Story = StoryObj

const BINDINGS = { apiVersion: 'rbac.authorization.k8s.io/v1', resource: 'rolebindings', namespace: NAMESPACE }
const open = async () => within(await screen.findByRole('dialog'))
const add = (form: any) => form.getByRole('button', { name: 'Add' })

export const User: Story = {
  async play() {
    const form = await open()
    await expect(add(form)).toBeDisabled()
    await expect(form.getByText('Full control of VMs, including consoles, migration and snapshots')).toBeVisible()
    await userEvent.selectOptions(form.getByLabelText('Role (ClusterRole)'), 'kubevirt.io:view')
    await userEvent.type(form.getByLabelText('User name'), ' ada@example.com ')
    await userEvent.click(add(form))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    const [made] = theCluster().list(BINDINGS)
    await expect(made).toMatchObject({ roleRef: { kind: 'ClusterRole', name: 'kubevirt.io:view' }, subjects: [user('ada@example.com')] })
    await expect(made.metadata.name).toMatch(/^kve-kubevirt-io-view-ada-example-com/)
    await expect(await screen.findByText('User ada@example.com → kubevirt.io:view')).toBeInTheDocument()
  },
}

export const ServiceAccount: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Subject'), 'ServiceAccount')
    await userEvent.type(form.getByLabelText('ServiceAccount name'), 'ci')
    await expect(form.getByLabelText('ServiceAccount namespace')).toHaveValue(NAMESPACE)
    await userEvent.click(add(form))
    await waitFor(() => expect(theCluster().list(BINDINGS)[0]?.subjects).toEqual([serviceAccount('ci', NAMESPACE)]))
  },
}

/** Without its namespace, the server would take the grant for nobody. */
export const ServiceAccountOfNowhere: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Subject'), 'ServiceAccount')
    await userEvent.type(form.getByLabelText('ServiceAccount name'), 'ci')
    await userEvent.clear(form.getByLabelText('ServiceAccount namespace'))
    await expect(add(form)).toBeDisabled()
  },
}

export const AnotherRole: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Role (ClusterRole)'), 'Other ClusterRole…')
    await userEvent.selectOptions(form.getByLabelText('Subject'), 'Group')
    await userEvent.type(form.getByLabelText('Group name'), 'platform')
    await expect(add(form)).toBeDisabled()
    await userEvent.type(form.getByLabelText('ClusterRole name'), 'images:reader')
    await userEvent.click(add(form))
    await waitFor(() => expect(theCluster().list(BINDINGS)[0]).toMatchObject({ roleRef: { name: 'images:reader' }, subjects: [group('platform')] }))
  },
}

const LONG = 'a-person-whose-name-is-long-enough-to-be-cut-off-in-a-label'
/** A user and a group of one name, and names that only differ where a label cannot, or at the far end. */
export const AlikeButNotTheSame: Story = {
  async play() {
    const grants: Array<[string, string]> = [['User', 'ops'], ['Group', 'ops'], ['Group', 'ops:'], ['User', `${LONG}-1`], ['User', `${LONG}-2`]]
    for (const [i, [kind, name]] of grants.entries()) {
      if (i) await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
      const form = await open()
      await userEvent.selectOptions(form.getByLabelText('Subject'), kind)
      await userEvent.type(form.getByLabelText(`${kind} name`), name)
      await userEvent.click(add(form))
      await waitFor(() => expect(theCluster().list(BINDINGS)).toHaveLength(i + 1))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    for (const { metadata } of theCluster().list(BINDINGS)) await expect(metadata.name).toMatch(/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])$/)
    // The same grant again is the same binding, and the server says that it is there.
    await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
    await userEvent.type((await open()).getByLabelText('User name'), 'ops')
    await userEvent.click(add(await open()))
    await expect(await screen.findByText(/already exists/)).toBeVisible()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(403, 'Forbidden', 'user "ada" is attempting to grant RBAC permissions not currently held') } } },
  async play() {
    const form = await open()
    await userEvent.type(form.getByLabelText('User name'), 'grace@example.com')
    await userEvent.click(add(form))
    await expect(await form.findByText(/permissions not currently held/)).toBeVisible()
    await expect(form.getByLabelText('User name')).toHaveValue('grace@example.com')
    await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
    await userEvent.click((await open()).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
    await expect(calls('resource.create')).toHaveLength(1)
  },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Subject'), 'ServiceAccount')
    await userEvent.type(form.getByLabelText('ServiceAccount name'), LONG)
  },
}
