import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { namespaceObjects } from '@/test/fixtures/namespaces'
import { calls, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import PolicyYamlDialog from './PolicyYamlDialog.vue'

const WEB = { apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: NAMESPACE, name: 'allow-web' }

const meta = {
  title: 'Namespace/PolicyYamlDialog',
  component: PolicyYamlDialog as never,
  render: dialog(PolicyYamlDialog),
  args: { policy: namespaceObjects().find((o) => o.metadata.name === 'allow-web') },
  parameters: { app: { objects: namespaceObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const open = async () => within(await screen.findByRole('dialog', { name: 'NetworkPolicy allow-web' }))

export const Default: Story = {
  async play() {
    const form = await open()
    await expect(await form.findByText(/192.0.2.128\/25/)).toBeVisible()
    await userEvent.click(form.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

/** Each change gives the policy a new version, and an edit has to start from the newest. */
export const ChangedMeanwhile: Story = {
  async play() {
    const form = await open()
    await form.findByText(/192.0.2.128\/25/)
    const { resourceVersion } = theCluster().change(WEB, { metadata: { labels: { team: 'somebody-else' } } }).metadata
    await expect(await form.findByText(/somebody-else/)).toBeInTheDocument()
    await userEvent.click(form.getByRole('button', { name: 'Edit' }))
    await userEvent.click(form.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls('resource.replace')).toMatchObject([{ body: { metadata: { resourceVersion } } }]))
    await form.findByRole('button', { name: 'Edit' })
  },
}

export const DeletedWhileOpen: Story = {
  async play() {
    const form = await open()
    await form.findByRole('button', { name: 'Edit' })
    theCluster().delete(WEB)
    await expect(await form.findByText(/This policy has been deleted/)).toBeVisible()
    await expect(form.queryByRole('button', { name: 'Edit' })).toBeNull()
    await expect(form.getByText(/192.0.2.128\/25/)).toBeVisible()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
