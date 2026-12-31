import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, waitFor } from 'storybook/test'
import { onBeforeUnmount } from 'vue'
import { ceph, cephOsds } from '@/test/fixtures/ceph'
import { press } from '@/test/fixtures/datacenter'
import CephOverview from './CephOverview.vue'
import { useCephPolling } from './useCeph'

const go = fn()
/** Alone. Its states are the stories of the Ceph panel. */
const meta = {
  title: 'Datacenter/Ceph/CephOverview',
  component: CephOverview,
  render: () => ({
    components: { CephOverview },
    setup() {
      onBeforeUnmount(useCephPolling())
      return { go }
    },
    template: '<main><h1 class="sr-only">Ceph</h1><CephOverview @go="go" /></main>',
  }),
  parameters: { app: { gateway: ceph() } },
} satisfies Meta<typeof CephOverview>
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Ceph is healthy' })).toBeVisible()
    await press('Show the OSDs')
    await waitFor(() => expect(go).toHaveBeenCalledWith('osds'))
  },
}
/** A manager that has only just started says little, and the page says no more. */
export const LittleKnown: Story = {
  parameters: { app: { gateway: ceph({ status: () => ({ configured: true, dashboard: true, health: { status: 'HEALTH_OK', checks: [] } }), osds: () => cephOsds({ pgStatuses: undefined }) }) } },
  async play({ canvas, canvasElement }) {
    await expect(await canvas.findByRole('heading', { name: 'Placement groups' })).toBeVisible()
    await expect(canvasElement).not.toHaveTextContent(/undefined|NaN/)
  },
}
/** How many copies there should be is known, and nothing is said to be missing. */
export const NoneMissing: Story = {
  parameters: { app: { gateway: ceph({ status: () => ({ configured: true, dashboard: true, health: { status: 'HEALTH_OK', checks: [] }, objects: { copies: 12 } }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('100.0%')).toBeVisible()
  },
}
/** Whatever order they come in, what is well comes first. */
export const PlacementGroups: Story = {
  parameters: { app: { gateway: ceph({ osds: () => cephOsds({ pgStatuses: { 'active+recovering': 2, 'active+clean': 180, 'active+undersized': 11 } }) }) } },
  async play({ canvas }) {
    await canvas.findByText('active+recovering')
    await expect(canvas.getAllByText(/^active\+/).map((e) => e.textContent!.trim())).toEqual(['active+clean', 'active+undersized', 'active+recovering'])
  },
}
