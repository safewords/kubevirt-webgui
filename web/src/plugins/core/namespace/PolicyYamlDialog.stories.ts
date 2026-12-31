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

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
