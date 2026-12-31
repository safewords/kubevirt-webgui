import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { press } from '@/test/fixtures/datacenter'
import { calls, fail, never } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import CreateNamespaceDialog from './CreateNamespaceDialog.vue'

const meta = {
  title: 'Datacenter/CreateNamespaceDialog',
  component: CreateNamespaceDialog,
  render: dialog(CreateNamespaceDialog),
} satisfies Meta<typeof CreateNamespaceDialog>
export default meta
type Story = StoryObj<typeof meta>

const name = () => screen.getByLabelText('Name*')
const problem = 'Use lowercase letters, digits and dashes, starting and ending with a letter or digit; up to 63 characters.'

export const Default: Story = {
  async play() {
    await waitFor(() => expect(name()).toHaveFocus())
    const user = await realUser()
    // Enter twice is still one namespace.
    await user.keyboard('team-vms{Enter}{Enter}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith('team-vms'))
    await expect(calls('resource.create')).toHaveLength(1)
    await expect(calls('resource.create')[0].body.metadata).toEqual({ name: 'team-vms', labels: {} })
  },
}

export const WithLabels: Story = {
  async play() {
    await userEvent.type(name(), 'shop')
    await userEvent.type(screen.getByLabelText('Description'), 'The shop')
    await press('Add label')
    await waitFor(() => expect(screen.getByLabelText('Key of label 1')).toHaveFocus())
    await userEvent.keyboard('team')
    await userEvent.type(screen.getByLabelText('Value of label 1'), 'web')
    await press('Add label')
    await userEvent.type(screen.getByLabelText('Value of label 2'), 'lost')
    await press('Create')
    await expect(await screen.findByText('A label with a value needs a key.')).toBeVisible()
    await userEvent.type(screen.getByLabelText('Key of label 2'), 'team')
    await expect(await screen.findByText('The label team is there twice.')).toBeVisible()
    await press('Create')
    await expect(calls('resource.create')).toHaveLength(0)
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove label team' })[1])
    await press('Add label')
    await press('Create')
    await waitFor(() => expect(calls('resource.create')[0].body.metadata).toEqual({ name: 'shop', labels: { team: 'web' }, annotations: { 'kubevirt-webgui/description': 'The shop' } }))
  },
}

/** It says what is wrong when someone tries, and not while they type. */
export const NotAName: Story = {
  async play() {
    await userEvent.type(name(), 'Team VMs')
    await expect(screen.queryByText(problem)).toBeNull()
    await press('Create')
    await expect(await screen.findByText(problem)).toBeVisible()
    await expect(name()).toHaveFocus()
    await userEvent.clear(name())
    await userEvent.type(name(), 'team-vms')
    await waitFor(() => expect(screen.queryByText(problem)).toBeNull())
    await press('Cancel')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(409, 'AlreadyExists', 'namespaces "shop" already exists') } } },
  async play() {
    const user = await realUser()
    await waitFor(() => expect(name()).toHaveFocus())
    await user.keyboard('shop{Enter}')
    await expect(await screen.findByText('namespaces "shop" already exists')).toBeVisible()
    await expect(name()).toHaveValue('shop')
  },
}
/** While it is being created, another click asks for nothing more. */
export const Creating: Story = {
  parameters: { app: { gateway: { 'resource.create': never } } },
  async play() {
    await userEvent.type(name(), 'shop')
    await press('Create')
    await press('Creating…')
    await expect(calls('resource.create')).toHaveLength(1)
    const user = await realUser()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}
export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    await press('Add label')
  },
}
