import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { broken, press, roleBinding, says, serviceAccount, thing } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { usualObjects } from '@/test/fixtures/objects'
import { calls, fail, never } from '@/test/gateway'
import { realUser } from '../../../../../.storybook/kit/user.js'
import ApiTokens from './ApiTokens.vue'

const subject = (name: string, namespace: string) => [{ kind: 'ServiceAccount', name, namespace }]
const objects = () => {
  const deployer = serviceAccount('deployer')
  deployer.metadata.annotations = { 'kubevirt-webgui/description': 'Rolls out new machine images' }
  return [
    ...usualObjects(),
    ...['default', 'ada'].map((name) => serviceAccount(name)),
    deployer,
    serviceAccount('scanner', 'lab'),
    roleBinding('deployer-edit', 'kubevirt.io:edit', subject('deployer', 'virtual-machines'), 'virtual-machines'),
    roleBinding('deployer-lab', 'view', subject('deployer', 'virtual-machines'), 'lab'),
    roleBinding('deployer-nodes', 'node-reader', subject('deployer', 'virtual-machines')),
    roleBinding('others', 'admin', subject('deployer', 'lab'), 'lab'),
    { ...roleBinding('empty', 'admin', [], 'lab'), subjects: undefined },
    thing('rbac.authorization.k8s.io/v1', 'ClusterRole', 'vm-operator', undefined),
  ]
}

const meta = {
  title: 'Datacenter/Permissions/ApiTokens',
  component: ApiTokens,
  args: { namespaces: ['lab', 'virtual-machines'], initial: 'virtual-machines' },
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta<typeof ApiTokens>
export default meta
type Story = StoryObj<typeof meta>

const row = async (canvas: any, name: string) => within((await canvas.findByText(name)).closest('tr')!)

export const Default: Story = {
  async play({ canvas }) {
    const deployer = await row(canvas, 'deployer')
    await waitFor(() => expect([...deployer.getByText(/^kubevirt.io:edit/).parentElement!.children].map((c) => c.textContent)).toEqual(['kubevirt.io:edit (virtual-machines)', 'view (lab)', 'node-reader (cluster)']))
    await expect(deployer.getByText('Rolls out new machine images')).toBeVisible()
    await expect((await row(canvas, 'ada')).getByText('no roles you can see')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Delete default' })).toBeDisabled()
    await userEvent.selectOptions(canvas.getByLabelText('Namespace'), 'lab')
    await expect(await canvas.findByText('scanner')).toBeVisible()
  },
}

export const Create: Story = {
  async play({ canvas }) {
    const name = canvas.getByLabelText('New ServiceAccount')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Create' })).toBeEnabled())
    await userEvent.type(name, 'CI bot')
    await press('Create')
    await expect(await canvas.findByText(/^Use lowercase letters/)).toBeVisible()
    await userEvent.clear(name)
    await waitFor(() => expect(canvas.queryByText(/^Use lowercase letters/)).toBeNull())
    await userEvent.type(name, 'ci-bot')
    await userEvent.type(canvas.getByLabelText('Description (optional)'), 'Tests')
    const user = await realUser()
    // Enter twice is still one account.
    await user.keyboard('{Enter}{Enter}')
    await expect(await canvas.findByText('ci-bot')).toBeVisible()
    await expect(calls('resource.create')).toHaveLength(1)
    await expect(calls('resource.create')[0]).toMatchObject({ namespace: 'virtual-machines', body: { metadata: { name: 'ci-bot', annotations: { 'kubevirt-webgui/description': 'Tests' } } } })
    await waitFor(() => expect(name).toHaveValue(''))
  },
}
export const CreateFails: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(409, 'AlreadyExists', 'serviceaccounts "deployer" already exists') } } },
  async play({ canvas }) {
    await userEvent.type(canvas.getByLabelText('New ServiceAccount'), 'deployer')
    await press('Create')
    await expect(await canvas.findByText('serviceaccounts "deployer" already exists')).toBeVisible()
    await expect(canvas.getByLabelText('New ServiceAccount')).toHaveValue('deployer')
    await userEvent.selectOptions(canvas.getByLabelText('Namespace'), 'lab')
    await waitFor(() => expect(canvas.queryByText('serviceaccounts "deployer" already exists')).toBeNull())
  },
}

export const GrantAndToken: Story = {
  async play() {
    await press('Grant role to deployer')
    await expect(await screen.findByLabelText('ServiceAccount name*')).toHaveValue('deployer')
    await expect(document.querySelector('datalist option[value=vm-operator]')).not.toBeNull()
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await press('Create token for deployer')
    await expect(await screen.findByRole('dialog', { name: 'Token for virtual-machines/deployer' })).toBeVisible()
    await press('Cancel')
  },
}

export const Delete: Story = {
  async play({ canvas }) {
    await press('Delete deployer')
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete ServiceAccount deployer' }))
    await expect(dialog.getByText(/^Every token of virtual-machines\/deployer stops working at once/)).toBeVisible()
    await expect(dialog.queryByText(/You are signed in with this account/)).toBeNull()
    await press('Cancel')
    await expect(calls('resource.delete')).toHaveLength(0)
    await press('Delete deployer')
    await userEvent.type(await screen.findByLabelText('Type deployer to confirm'), 'deployer')
    await press('Delete account')
    await waitFor(() => expect(canvas.queryByText('deployer')).toBeNull())
  },
}
/** The account they are signed in with. */
export const DeleteOwn: Story = {
  async play() {
    await press('Delete ada')
    await expect(await screen.findByText(/You are signed in with this account\. Deleting it signs you out for good\./)).toBeVisible()
    await press('Cancel')
  },
}
export const DeleteFails: Story = {
  parameters: { app: { gateway: { 'resource.delete': fail(409, 'Conflict', 'the account is being used') } } },
  async play() {
    await press('Delete deployer')
    await userEvent.type(await screen.findByLabelText('Type deployer to confirm'), 'deployer')
    await press('Delete account')
    await says('the account is being used')
  },
}

export const ReadOnly: Story = {
  parameters: { app: { denied: ['create *', 'delete *', 'list clusterrolebindings'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('deployer')).toBeVisible()
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Create' })).toHaveAttribute('title', 'You may not create ServiceAccounts here'))
    for (const name of ['Grant role to deployer', 'Create token for deployer', 'Delete deployer']) await expect(canvas.getByRole('button', { name })).toBeDisabled()
  },
}
let failing = true
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch serviceaccounts': (asked: any) => (failing ? broken(asked) : asked.emit({ type: 'SYNC', items: [serviceAccount('deployer')], resourceVersion: '1' })) } } },
  beforeEach: () => void (failing = true),
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the ServiceAccounts')).toBeVisible()
    failing = false
    await press('Try again')
    await expect(await canvas.findByText('deployer')).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch serviceaccounts': never } } },
}
/** A cluster without RBAC has accounts and no roles. */
export const Empty: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'cluster.discovery': () => discoveryWithout('rbac.authorization.k8s.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No ServiceAccounts in this namespace')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
