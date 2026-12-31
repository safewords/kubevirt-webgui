import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, waitFor } from 'storybook/test'
import { onBeforeUnmount } from 'vue'
import { ceph } from '@/test/fixtures/ceph'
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
