import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import { onBeforeUnmount } from 'vue'
import { ceph, cephOsds, cephStatus, GiB, osd, PiB, TiB, unreachable } from '@/test/fixtures/ceph'
import { storageClass, usualObjects } from '@/test/fixtures/objects'
import CephPools from './CephPools.vue'
import { useCephPolling } from './useCeph'

const meta = {
  title: 'Datacenter/Ceph/CephPools',
  component: CephPools,
  render: () => ({
    components: { CephPools },
    setup() {
      onBeforeUnmount(useCephPolling())
    },
    template: '<main><h1 class="sr-only">Ceph</h1><CephPools /></main>',
  }),
  parameters: { app: { gateway: ceph(), objects: () => [...usualObjects(), storageClass('fast-xfs'), storageClass('elsewhere', { provisioner: 'nfs.example.com' }), storageClass('files', { provisioner: 'cephfs.csi.ceph.com', parameters: { pool: null, fsName: 'files' } })] } },
} satisfies Meta<typeof CephPools>
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('73.0% used')).toBeVisible()
    await expect(canvas.getByText('under 0.1% used')).toBeVisible()
    await expect(await canvas.findByText('storage class fast-xfs')).toBeVisible()
    await expect(canvas.getByText('SSD · 4 OSDs', { exact: false })).toBeVisible()
  },
}
/** Petabytes, a pool nearly full, one whose type and use are not known, and an OSD of no size. */
export const Extremes: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({ pools: [{ id: '3', name: 'new', type: 'replicated', storedBytes: null, maxAvailBytes: GiB, percentUsed: 0, objects: 0, pgs: 1 }, { id: '1', name: 'a-pool-with-a-name-that-goes-on-for-rather-a-long-time', type: 'erasure', storedBytes: 3 * PiB, maxAvailBytes: GiB, percentUsed: 97, objects: 1, pgs: 2048 }, { id: '2', name: 'unknown', type: null, storedBytes: null, maxAvailBytes: null, percentUsed: null, objects: null, pgs: null }] }),
        osds: () => cephOsds({ osds: [osd(0, { deviceClass: null, totalBytes: 20 * TiB, usedBytes: 21 * TiB }), osd(1, { totalBytes: 0 }), osd(4)] }),
      }),
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('97.0% used')).toBeVisible()
    await expect(canvas.getByText('use not known')).toBeVisible()
    await expect(canvas.getByText(/3\.0 PiB/)).toBeVisible()
    await expect(canvas.getByText('OTHER · 1 OSD', { exact: false })).toBeVisible()
  },
}
/** No manager answers with figures: no pools, and the classes' disks still show. */
export const WithoutFigures: Story = {
  parameters: { app: { gateway: ceph({ status: () => unreachable }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The pools are not known: no manager answered with figures.')).toBeVisible()
    await expect(canvas.getByText('SSD · 4 OSDs', { exact: false })).toBeVisible()
  },
}
export const NoPools: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ pools: [] }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Ceph reports no pools.')).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
