import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { address, press, says, screenOf } from '@/test/fixtures/datacenter'
import { namespace, pvc, usualObjects } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster } from '@/test/gateway'
import NamespacesPanel from './NamespacesPanel.vue'

const NAMESPACES = { apiVersion: 'v1', resource: 'namespaces' }

const meta = {
  title: 'Datacenter/NamespacesPanel',
  component: NamespacesPanel,
  render: screenOf(NamespacesPanel),
  parameters: { layout: 'fullscreen', app: { objects: () => [...usualObjects(), pvc('waiting', { status: { capacity: null } }, 'lab'), namespace('shop', { metadata: { annotations: { 'openshift.io/description': 'The shop and everything it needs, looked after by the web team.' } } }), namespace('leaving', { status: { phase: 'Terminating' } })] } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    const row = within((await canvas.findByRole('button', { name: 'lab' })).closest('tr')!)
    await waitFor(() => expect(row.getByText('120.0 GiB')).toBeVisible())
    await expect(within(canvas.getByRole('button', { name: /^kubevirt/ })).getByText('system')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Delete leaving' })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: 'lab' }))
    await waitFor(() => expect(address()).toBe('/c/namespace/lab'))
  },
}

/** It says what goes with it, wants the name typed, and the row follows it out. */
export const Delete: Story = {
  parameters: { app: { gateway: { 'resource.delete': ({ params, cluster }: any) => cluster.change(params, { status: { phase: 'Terminating' } }) } } },
  async play({ canvas }) {
    await press('Delete lab')
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete namespace lab' }))
    await expect(dialog.getByText(/including 2 virtual machines and 3 disks\. This cannot be undone\./)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(calls('resource.delete')).toHaveLength(0)
    await press('Delete lab')
    await userEvent.type(await screen.findByLabelText('Type lab to confirm'), 'lab')
    await press('Delete namespace')
    await waitFor(() => expect(within(canvas.getByRole('button', { name: 'lab' }).closest('tr')!).getByText('Terminating')).toBeVisible())
    theCluster().delete({ ...NAMESPACES, name: 'lab' })
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'lab' })).toBeNull())
  },
}
export const DeleteSystem: Story = {
  async play() {
    await press('Delete cdi')
    await expect(await screen.findByText(/cdi is a system namespace/)).toBeVisible()
    await press('Cancel')
  },
}
export const DeleteFails: Story = {
  parameters: { app: { gateway: { 'resource.delete': fail(409, 'Conflict', 'the namespace is being used') } } },
  async play() {
    await press('Delete shop')
    await userEvent.type(await screen.findByLabelText('Type shop to confirm'), 'shop')
    await press('Delete namespace')
    await says('the namespace is being used')
  },
}

export const Create: Story = {
  async play() {
    await press('Create')
    await screen.findByRole('dialog', { name: 'Create namespace' })
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(address()).toBe('/dc')
    await press('Create')
    await userEvent.type(await screen.findByLabelText('Name*'), 'team-vms')
    await userEvent.click(screen.getAllByRole('button', { name: 'Create' }).at(-1)!)
    await waitFor(() => expect(address()).toBe('/c/namespace/team-vms'))
  },
}

let failing = false
/** A refresh that fails says so and can be tried again. */
export const RefreshFails: Story = {
  parameters: {
    app: {
      gateway: {
        'cluster.namespaces': () => {
          if (failing) throw { code: 'Timeout', status: 504, message: 'the API server did not answer' }
          return { canList: true, namespaces: [{ name: 'default', phase: 'Active' }, { name: 'bare' }] }
        },
      },
    },
  },
  beforeEach: () => void (failing = false),
  async play({ canvas }) {
    await canvas.findByRole('button', { name: /^default/ })
    failing = true
    await press('Refresh')
    await expect(await canvas.findByText('Could not load the namespaces')).toBeVisible()
    await expect(canvas.getByRole('button', { name: /^default/ })).toBeVisible()
    failing = false
    await press('Try again')
    await waitFor(() => expect(canvas.queryByText('Could not load the namespaces')).toBeNull())
  },
}
/** Only what this browser knows of, and nothing to create or delete. */
export const MayNotList: Story = {
  parameters: { app: { denied: ['* namespaces'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Limited view')).toBeVisible()
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Create' })).toHaveAttribute('title', 'You may not create namespaces'))
    await expect(canvas.getByRole('button', { name: /^Delete/ })).toBeDisabled()
  },
}
export const Empty: Story = {
  parameters: { app: { gateway: { 'cluster.namespaces': () => ({ canList: true, namespaces: [] }), 'watch namespaces': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No namespaces')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
