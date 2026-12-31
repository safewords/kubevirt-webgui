import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { namespaceObjects } from '@/test/fixtures/namespaces'
import { panel } from '@/test/story'
import VmFirewall from './VmFirewall.vue'

const meta = {
  title: 'Network/VmFirewall',
  component: VmFirewall as never,
  render: panel(VmFirewall, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: namespaceObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

/** The namespace's firewall, with only what is about this machine. NamespaceFirewall's stories have the rest. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('allow-web')).toBeVisible()
    await expect(canvas.getByText('fw-vms-default-drop-in')).toBeVisible()
    await expect(canvas.queryByText('database-out')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
