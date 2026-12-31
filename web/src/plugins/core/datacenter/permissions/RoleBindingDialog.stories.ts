import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { press } from '@/test/fixtures/datacenter'
import { calls, fail, never } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../../.storybook/kit/user.js'
import RoleBindingDialog from './RoleBindingDialog.vue'

const meta = {
  title: 'Datacenter/Permissions/RoleBindingDialog',
  component: RoleBindingDialog,
  render: dialog(RoleBindingDialog),
  args: { namespaces: ['lab', 'virtual-machines'], namespace: 'lab', clusterRoles: ['vm-operator', 'edit', 'backup'] },
} satisfies Meta<typeof RoleBindingDialog>
export default meta
type Story = StoryObj<typeof meta>

const field = (name: string) => screen.getByLabelText(name)
const sent = () => calls('resource.create').map((p) => p.body)

export const Default: Story = {
  async play() {
    await expect(screen.getByText('Manage and operate VMs', { selector: 'p' })).toBeVisible()
    await userEvent.type(field('User name*'), 'alice@example.com')
    const user = await realUser()
    // Enter twice is still one permission.
    await user.keyboard('{Enter}{Enter}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(sent()).toHaveLength(1)
    await expect(sent()[0]).toMatchObject({
      metadata: { name: expect.stringMatching(/^kubevirt-io-edit-alice-example-com-\w{4}$/), namespace: 'lab' },
      roleRef: { kind: 'ClusterRole', name: 'kubevirt.io:edit' },
      subjects: [{ kind: 'User', name: 'alice@example.com', apiGroup: 'rbac.authorization.k8s.io' }],
    })
  },
}
/** A Role is one of the namespace's own: none of the cluster's roles is offered for it. */
export const RoleOfTheNamespace: Story = {
  async play() {
    await userEvent.selectOptions(field('Role kind'), 'Role')
    await expect(field('Role*')).toHaveValue('')
    await expect(document.querySelectorAll('datalist option')).toHaveLength(0)
    await userEvent.selectOptions(field('Namespace'), 'virtual-machines')
    await expect(screen.getByText('A Role defined in virtual-machines.')).toBeVisible()
    await userEvent.type(field('Role*'), 'pod-reader')
    await userEvent.selectOptions(field('Subject kind'), 'Group')
    await userEvent.type(field('Group*'), 'oidc:vm-operators')
    await userEvent.type(field('Binding name'), 'readers')
    await press('Add permission')
    await waitFor(() => expect(sent()[0]).toMatchObject({ metadata: { name: 'readers', namespace: 'virtual-machines' }, roleRef: { kind: 'Role', name: 'pod-reader' }, subjects: [{ kind: 'Group', name: 'oidc:vm-operators' }] }))
  },
}
export const BackToClusterRole: Story = {
  async play() {
    await userEvent.selectOptions(field('Role kind'), 'Role')
    await userEvent.selectOptions(field('Role kind'), 'ClusterRole')
    await expect(field('Role*')).toHaveValue('kubevirt.io:edit')
    await expect([...document.querySelectorAll<HTMLOptionElement>('datalist option')].map((o) => o.value).slice(-2)).toEqual(['backup', 'vm-operator'])
    await userEvent.clear(field('Role*'))
    await userEvent.type(field('Role*'), 'vm-operator')
    await expect(screen.getByText('A role of your cluster')).toBeVisible()
  },
}
export const ForServiceAccount: Story = {
  args: { subject: { kind: 'ServiceAccount', name: 'ci-bot', namespace: 'lab' } },
  async play() {
    await userEvent.selectOptions(field('ServiceAccount namespace'), 'virtual-machines')
    await press('Add permission')
    await waitFor(() => expect(sent()[0].subjects).toEqual([{ kind: 'ServiceAccount', name: 'ci-bot', namespace: 'virtual-machines' }]))
  },
}
/** It says what is missing and goes there. */
export const Incomplete: Story = {
  async play() {
    await userEvent.type(field('Binding name'), 'Not A Name')
    await press('Add permission')
    await expect(await screen.findByText('Which user should have it?')).toBeVisible()
    await expect(screen.getByText('Use lowercase letters, digits, dashes, dots and colons.')).toBeVisible()
    await waitFor(() => expect(field('User name*')).toHaveFocus())
    await userEvent.selectOptions(field('Subject kind'), 'ServiceAccount')
    await expect(await screen.findByText('Which ServiceAccount should have it?')).toBeVisible()
    await userEvent.clear(field('Role*'))
    await expect(await screen.findByText('Which role should they have?')).toBeVisible()
    await press('Add permission')
    await waitFor(() => expect(field('Role*')).toHaveFocus())
    await expect(sent()).toEqual([])
    await press('Cancel')
    await waitFor(() => expect(closed).toHaveBeenCalled())
  },
}
/** A name of only signs still gets a binding with a name. */
export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(403, 'Forbidden', 'user "ada" is attempting to grant RBAC permissions not currently held') } } },
  async play() {
    await userEvent.type(field('User name*'), '{Shift}???')
    await press('Add permission')
    await expect(await screen.findByText(/not currently held/)).toBeVisible()
    await expect(screen.getByRole('button', { name: 'Add permission' })).toBeEnabled()
  },
}
/** While it is being added, another click asks for nothing more. */
export const Adding: Story = {
  parameters: { app: { gateway: { 'resource.create': never } } },
  async play() {
    await userEvent.type(field('User name*'), 'alice@example.com')
    await press('Add permission')
    await press('Adding…')
    await expect(sent()).toHaveLength(1)
    const user = await realUser()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalled())
  },
}
export const Phone: Story = { args: { subject: { kind: 'ServiceAccount', name: 'ci-bot' } }, globals: { viewport: { value: 'phone320' } } }
