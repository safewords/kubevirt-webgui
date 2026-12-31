import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { namespaceObjects, quota } from '@/test/fixtures/namespaces'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import QuotaDialog from './QuotaDialog.vue'

const team = () => namespaceObjects().find((o) => o.kind === 'ResourceQuota')!
const TEAM = { apiVersion: 'v1', resource: 'resourcequotas', namespace: NAMESPACE, name: 'team-quota' }

const meta = {
  title: 'Namespace/QuotaDialog',
  component: QuotaDialog as never,
  render: dialog(QuotaDialog),
  args: { namespace: NAMESPACE },
  parameters: { app: { objects: namespaceObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const open = async () => within(await screen.findByRole('dialog'))
const fill = async (form: any, values: Record<string, string>) => {
  for (const [label, value] of Object.entries(values)) {
    await userEvent.clear(form.getByLabelText(label))
    if (value) await userEvent.type(form.getByLabelText(label), value)
  }
}

export const Add: Story = {
  async play() {
    const form = await open()
    await expect(form.getByLabelText('Name')).toHaveValue('vm-quota')
    await fill(form, { Name: 'small team', 'Memory requests': '64 GB', 'CPU requests': ' 7500m ' })
    await expect(form.getByText('Use lowercase letters, digits and dashes, up to 63 characters.')).toBeVisible()
    await expect(form.getByText('Not a valid quantity')).toBeVisible()
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()
    await fill(form, { Name: 'small-team', 'Memory requests': '64Gi', 'Virtual machines': '5' })
    await expect(form.queryByText('Not a valid quantity')).toBeNull()
    await userEvent.click(form.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(theCluster().get({ ...TEAM, name: 'small-team' }).spec).toEqual({ hard: { 'requests.cpu': '7500m', 'requests.memory': '64Gi', 'count/virtualmachines.kubevirt.io': '5' } })
  },
}

/** Emptying a field takes that limit away; it does not set it to nothing. */
export const Edit: Story = {
  args: { quota: team() },
  async play() {
    const form = await open()
    await expect(form.getByLabelText('Name')).toBeDisabled()
    await expect(form.getByLabelText('CPU requests')).toHaveValue('16')
    await fill(form, { 'CPU requests': '', 'Storage requests': '2Ti' })
    await userEvent.click(form.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(theCluster().get(TEAM).spec).toEqual({ hard: { 'requests.memory': '64Gi', 'requests.storage': '2Ti', 'count/virtualmachines.kubevirt.io': '3', 'limits.cpu': '0' } })
  },
}

/** Somebody else raised the CPU limit while the dialog was open. */
export const ChangedElsewhere: Story = {
  args: { quota: team() },
  async play() {
    const form = await open()
    theCluster().change(TEAM, { spec: { hard: { 'requests.cpu': '32' } } })
    await fill(form, { 'Memory requests': '96Gi' })
    await userEvent.click(form.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(theCluster().get(TEAM).spec!.hard).toMatchObject({ 'requests.cpu': '32', 'requests.memory': '96Gi' })
  },
}

/** Machines are counted whole, and a quota that limits nothing is not made. */
export const WholeNumbers: Story = {
  async play() {
    const form = await open()
    await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()
    await expect(form.getByText(/Fill in at least one limit/)).toBeVisible()
    for (const wrong of ['1.5', '2Gi', '-1']) {
      await fill(form, { 'Virtual machines': wrong })
      await expect(form.getByText('Not a whole number')).toBeVisible()
      await expect(form.getByRole('button', { name: 'Create' })).toBeDisabled()
    }
    await fill(form, { 'Virtual machines': '2', Pods: '1k' })
    await expect(form.getByRole('button', { name: 'Create' })).toBeEnabled()
  },
}

/** Kubernetes allows dots in the name of a quota, so one made elsewhere may have them. */
export const NameFromElsewhere: Story = {
  args: { quota: quota('team.compute', { pods: '10' }, {}) },
  parameters: { app: { objects: () => [...namespaceObjects(), quota('team.compute', { pods: '10' }, {})] } },
  async play() {
    const form = await open()
    await fill(form, { Pods: '20' })
    await expect(form.queryByText(/Use lowercase letters/)).toBeNull()
    await userEvent.click(form.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(theCluster().get({ ...TEAM, name: 'team.compute' }).spec!.hard).toEqual({ pods: '20' }))
  },
}

/** What was filled in stays, to try again. */
export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(403, 'Forbidden', 'resourcequotas is forbidden: User "ada" cannot create resource "resourcequotas"') } } },
  async play() {
    const form = await open()
    await fill(form, { Pods: '10' })
    await userEvent.click(form.getByRole('button', { name: 'Create' }))
    await expect(await form.findByText(/resourcequotas is forbidden/)).toBeVisible()
    await expect(form.getByLabelText('Pods')).toHaveValue('10')
    await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
    await userEvent.click((await open()).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
    await expect(calls('resource.create')).toHaveLength(1)
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
