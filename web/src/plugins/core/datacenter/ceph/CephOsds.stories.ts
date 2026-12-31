import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { onBeforeUnmount } from 'vue'
import { ceph, cephOsds, cephStatus, degradedOsds, degradedStatus, osd, PiB, promOsd, unreachable } from '@/test/fixtures/ceph'
import { closeDialog, press, says } from '@/test/fixtures/datacenter'
import { condition, merge, usualObjects } from '@/test/fixtures/objects'
import { calls, fail } from '@/test/gateway'
import CephOsds from './CephOsds.vue'
import { useCephPolling } from './useCeph'

const meta = {
  title: 'Datacenter/Ceph/CephOsds',
  component: CephOsds,
  render: () => ({
    components: { CephOsds },
    setup() {
      onBeforeUnmount(useCephPolling())
    },
    template: '<main><h1 class="sr-only">Ceph</h1><CephOsds /></main>',
  }),
  parameters: { app: { gateway: ceph() } },
} satisfies Meta<typeof CephOsds>
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await press('osd.0')
    await expect(await screen.findByRole('dialog', { name: 'osd.0 on heron' })).toBeVisible()
    await closeDialog()
    await expect(canvas.getByText(/No OSDs\. This machine runs mds\./)).toBeVisible()
    // The rest of the row opens it too.
    await userEvent.click(within(canvas.getByRole('region', { name: 'OSDs on kestrel' })).getAllByText('up · in')[0])
    await expect(await screen.findByRole('dialog', { name: 'osd.2 on kestrel' })).toBeVisible()
    await closeDialog()
  },
}

/** Taking a machine down for a while, and back. */
export const Maintenance: Story = {
  async play({ canvas }) {
    await press('Prepare heron for maintenance')
    const dialog = within(await screen.findByRole('dialog', { name: 'Prepare heron for maintenance' }))
    await expect(dialog.getByText(/Sets noout on osd\.0, osd\.1/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(calls('ceph.flag')).toHaveLength(0)
    await press('Prepare heron for maintenance')
    await press('Set noout')
    await waitFor(() => expect(calls('ceph.flag')).toEqual([{ flag: 'noout', enabled: true, osds: [0, 1] }]))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'End maintenance on heron' })).toBeVisible(), { timeout: 5000 })
    await press('End maintenance on heron')
    await press('Clear noout')
    await waitFor(() => expect(calls('ceph.flag')[1]).toEqual({ flag: 'noout', enabled: false, osds: [0, 1] }))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Prepare heron for maintenance' })).toBeVisible(), { timeout: 5000 })
  },
}

/** A flag reaches the whole cluster, and the dialog says so. */
export const Flags: Story = {
  async play({ canvas }) {
    const flag = () => canvas.getByRole('switch', { name: 'Don’t recover (norecover)' })
    await userEvent.click(await canvas.findByRole('switch', { name: 'Don’t recover (norecover)' }))
    await waitFor(() => expect(flag()).toBeEnabled())
    if (!screen.queryByRole('dialog')) await userEvent.click(flag())
    await expect(await screen.findByRole('dialog', { name: 'Set norecover for the whole cluster' })).toBeVisible()
    await press('Cancel')
    await expect(calls('ceph.flag')).toHaveLength(0)
    await userEvent.click(flag())
    await press('Set norecover')
    await waitFor(() => expect(calls('ceph.flag')).toEqual([{ flag: 'norecover', enabled: true }]))
    await waitFor(() => expect(flag()).toHaveAttribute('aria-checked', 'true'), { timeout: 5000 })
    await userEvent.click(flag())
    await press('Clear norecover')
    await waitFor(() => expect(flag()).toHaveAttribute('aria-checked', 'false'), { timeout: 5000 })
  },
}
export const FlagRefused: Story = {
  parameters: { app: { gateway: { 'ceph.flag': fail(403, 'Forbidden', 'managing Ceph needs permission to update nodes in Kubernetes') } } },
  async play() {
    await press('Prepare heron for maintenance')
    await press('Set noout')
    await says('managing Ceph needs permission to update nodes in Kubernetes')
  },
}

export const MachineDown: Story = {
  parameters: {
    app: {
      objects: () => usualObjects().map((o) => (o.kind === 'Node' && o.metadata.name === 'plover' ? merge(o, { status: { conditions: [condition('Ready', 'Unknown')] } }) : o)),
      gateway: ceph({ status: degradedStatus, osds: () => degradedOsds({ osds: degradedOsds().osds.map((o: any) => (o.id === 0 ? { ...o, in: false, flags: ['noout'] } : o)) }) }),
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText(/Every OSD on this machine is down/)).toBeVisible()
    await expect(await canvas.findByText('node not ready')).toBeVisible()
    await expect(canvas.getAllByText('down · in')).toHaveLength(2)
    await expect(canvas.getByText('up · out')).toBeVisible()
    await expect(await canvas.findByText('118 ms')).toBeVisible()
    await expect(canvas.getByRole('switch', { name: /\(noout\)/ })).toHaveAttribute('aria-checked', 'true')
  },
}

/** Sizes no bar is wide enough for, and OSDs that are on no machine at all. */
export const Extremes: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({ osds: [promOsd(0, { commitLatencyMs: null })], history: undefined }),
        osds: () => cephOsds({
          osds: [
            osd(0, { usedBytes: 21 * PiB, totalBytes: 20 * PiB, readBytes: 9e12, readOps: 2_400_000 }),
            osd(1, { usedBytes: 1024, totalBytes: 20 * PiB }),
            osd(2, { usedBytes: 80, totalBytes: 100 }),
            osd(9, { host: null, deviceClass: null, crushWeight: null, reweight: null, totalBytes: 0, usedBytes: 0, pgs: 0, up: false, in: false }),
          ],
          hosts: [{ name: 'heron', services: null }, { name: 'sparrow', services: null }],
        }),
      }),
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('105.0% of 20.0 PiB')).toBeVisible()
    await expect(canvas.getByText('under 0.1% of 20.0 PiB')).toBeVisible()
    await expect(canvas.getByText('2.4M op/s', { exact: false })).toBeVisible()
    await expect(canvas.getByRole('heading', { name: 'On no known machine' })).toBeVisible()
    await expect(canvas.getByText(/runs nothing Ceph knows of/)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Prepare no/ })).toBeNull()
  },
}

/** Only the prometheus figures: which OSDs there are and how fast, and nothing to press. */
export const WithoutDashboard: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ flags: ['noscrub'], osds: [promOsd(0), promOsd(5, { host: null, deviceClass: null })] }), osds: () => ({ available: false, reason: 'not configured' }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Read-only view')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'osd.5' })).toBeVisible()
    await expect(canvas.getByRole('switch', { name: /\(noscrub\)/ })).toBeDisabled()
    await expect(canvas.getByRole('switch', { name: /\(noscrub\)/ })).toHaveAttribute('aria-checked', 'true')
  },
}
export const LookingOnly: Story = {
  parameters: { app: { gateway: ceph({ osds: () => cephOsds({ manage: false, flags: undefined }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/You can see the OSDs but not change them/)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /maintenance/ })).toBeNull()
  },
}
/** Ceph answers, and says nothing of its flags: they may be set, so none is shown as clear to change. */
export const FlagsNotKnown: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ flags: undefined }), osds: () => cephOsds({ flags: null, osds: cephOsds().osds.map((o: any) => ({ ...o, flags: null })) }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/Which flags are set is not known/)).toBeVisible()
    await expect(canvas.getByRole('switch', { name: /\(noscrub\)/ })).toBeDisabled()
    for (const button of canvas.getAllByRole('button', { name: /for maintenance/ })) await expect(button).toBeDisabled()
  },
}
export const NoOsds: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ osds: undefined, flags: undefined }), osds: () => ({ available: true, manage: true, osds: [] }) }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Ceph reports no OSDs.')).toBeVisible()
  },
}
/** Nothing answers: that is not the same as no OSDs. */
export const NothingAnswers: Story = {
  parameters: { app: { gateway: { 'ceph.status': () => unreachable, 'ceph.osds': () => ({ available: false, reason: 'could not connect' }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The OSDs are not known: Ceph gave no answer.')).toBeVisible()
  },
}
/** The dashboard answers, and the manager with the figures does not. */
export const WithoutFigures: Story = {
  parameters: { app: { gateway: ceph({ status: () => unreachable }) } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('button', { name: 'osd.0' })).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
