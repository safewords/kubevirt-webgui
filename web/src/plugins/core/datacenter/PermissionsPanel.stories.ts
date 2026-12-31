import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import { accessRules, press, screenOf } from '@/test/fixtures/datacenter'
import PermissionsPanel from './PermissionsPanel.vue'

const meta = {
  title: 'Datacenter/PermissionsPanel',
  component: PermissionsPanel,
  render: screenOf(PermissionsPanel),
  parameters: { layout: 'fullscreen', app: { gateway: { 'access.rules': () => accessRules() } } },
} satisfies Meta
export default meta
type Story = StoryObj

/** It starts in the namespace the person works in. */
export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Effective rules in virtual-machines' })).toBeVisible()
    await press('Role bindings')
    await expect(await canvas.findByRole('region', { name: 'Role bindings' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Role bindings' })).toHaveAttribute('aria-pressed', 'true')
    await press('API tokens')
    await expect(await canvas.findByLabelText('New ServiceAccount')).toBeVisible()
    await press('My permissions')
    await expect(await canvas.findByRole('heading', { name: /^Effective rules/ })).toBeVisible()
  },
}
/** Without a namespace of their own. */
export const NoHome: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules(), 'auth.resume': () => ({ user: { username: 'ada@example.com', uid: '1', groups: [] }, expires: Date.now() / 1000 + 3600 }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: /^Effective rules in/ })).toBeVisible()
  },
}
