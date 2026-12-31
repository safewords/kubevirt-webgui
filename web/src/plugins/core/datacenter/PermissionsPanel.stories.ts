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
const nowhere = { user: { username: 'ada@example.com', uid: '1', groups: [] }, expires: Date.now() / 1000 + 3600 }
/** They may not list namespaces, and none is known. */
export const NoNamespaceKnown: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules(), 'auth.resume': () => nowhere, 'cluster.namespaces': () => ({ canList: false, namespaces: [] }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Effective rules in default' })).toBeVisible()
  },
}
export const NoDefault: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules(), 'auth.resume': () => nowhere, 'cluster.namespaces': () => ({ canList: true, namespaces: [{ name: 'shop' }, { name: 'lab' }] }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Effective rules in lab' })).toBeVisible()
  },
}
/** Without a namespace of their own. */
export const NoHome: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules(), 'auth.resume': () => nowhere } } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Effective rules in default' })).toBeVisible()
  },
}
