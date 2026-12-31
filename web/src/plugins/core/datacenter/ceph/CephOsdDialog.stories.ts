import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { defineComponent, h, onBeforeUnmount } from 'vue'
import { ceph, cephOsds, cephStatus, degradedStatus, GiB, osd, osdDetail, promOsd, smart } from '@/test/fixtures/ceph'
import { press, says } from '@/test/fixtures/datacenter'
import { calls, fail, never } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import CephOsdDialog from './CephOsdDialog.vue'
import { useCephPolling } from './useCeph'

const meta = {
  title: 'Datacenter/Ceph/CephOsdDialog',
  component: CephOsdDialog,
  render: (args: Record<string, unknown>) => {
    const Page = dialog(CephOsdDialog)(args)
    // The panel under it has been asking for a while.
    return defineComponent({
      setup() {
        onBeforeUnmount(useCephPolling())
        return () => h(Page)
      },
    })
  },
  args: { id: 0 },
  parameters: { app: { gateway: ceph() } },
} satisfies Meta<typeof CephOsdDialog>
export default meta
type Story = StoryObj

/** The dialog on top. */
const top = () => within(screen.getAllByRole('dialog').at(-1)!)
const weight = () => screen.getByRole('spinbutton', { name: 'Reweight' })

export const Default: Story = {
  async play() {
    await expect(await screen.findByText('Example SSD 2TB')).toBeVisible()
    await expect(screen.getByText('SMART passed')).toBeVisible()
    await expect(screen.getByText('17,532 h (2.0 y)')).toBeVisible()
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(closed).toHaveBeenCalled())
  },
}

/** It says how much moves before it moves. */
export const MarkOut: Story = {
  async play() {
    await press('Mark out')
    await expect(await screen.findByRole('dialog', { name: 'Mark osd.0 out' })).toBeVisible()
    await expect(top().getByText(/copies what it holds \(614\.4 GiB\) to other OSDs/)).toBeVisible()
    await expect(top().queryByText(/already missing/)).toBeNull()
    await waitFor(() => expect(top().getByRole('button', { name: 'Cancel' })).toHaveFocus())
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
    await expect(calls('ceph.osd.action')).toHaveLength(0)
    await press('Mark out')
    await press('Mark osd.0 out')
    await waitFor(() => expect(calls('ceph.osd.action')).toEqual([{ id: 0, action: 'out' }]))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark in' })).toBeVisible(), { timeout: 5000 })
    await press('Mark in')
    await press('Mark osd.0 in')
    await waitFor(() => expect(calls('ceph.osd.action')[1]).toEqual({ id: 0, action: 'in' }))
  },
}

/** While copies are missing, taking another disk out deserves a second thought. */
export const MarkOutWhileDegraded: Story = {
  parameters: { app: { gateway: ceph({ status: degradedStatus, osds: () => cephOsds({ osds: [osd(0, { usedBytes: 0 })] }) }) } },
  async play() {
    await press('Mark out')
    await expect(await screen.findByText(/21,420 data copies are already missing/)).toBeVisible()
    await expect(top().getByText(/what it holds \(its data\)/)).toBeVisible()
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
  },
}

/** An emptied field is not a zero, and a zero says what it does. */
export const Reweight: Story = {
  async play() {
    await waitFor(() => expect(weight()).toHaveValue(1))
    await userEvent.clear(weight())
    await press('Apply')
    await expect(await screen.findByText('Enter a number from 0 to 1.')).toBeVisible()
    await userEvent.type(weight(), '3')
    await press('Apply')
    await expect(screen.getByText('Enter a number from 0 to 1.')).toBeVisible()
    await expect(calls('ceph.osd.action')).toHaveLength(0)
    await userEvent.clear(weight())
    await userEvent.type(weight(), '0')
    await press('Apply')
    await expect(await screen.findByText(/With a weight of 0 osd\.0 holds nothing: everything on it \(614\.4 GiB\)/)).toBeVisible()
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
    await userEvent.clear(weight())
    await userEvent.type(weight(), '0.75')
    await press('Apply')
    await expect(await screen.findByText(/About 153\.6 GiB of the 614\.4 GiB on osd\.0 moves/)).toBeVisible()
    await press('Reweight osd.0 from 1 to 0.75')
    await waitFor(() => expect(calls('ceph.osd.action')).toEqual([{ id: 0, action: 'reweight', weight: 0.75 }]))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled(), { timeout: 5000 })
  },
}
/** An OSD whose weight the dashboard does not say has its full share. */
export const WeightNotSaid: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ osds: [promOsd(0, { commitLatencyMs: 140 })] }), osds: () => cephOsds({ osds: [osd(0, { reweight: null, pgs: null })] }), detail: () => ({ devices: [], smart: null }) }) } },
  async play() {
    await expect(await screen.findByText(/takes 140 ms to commit a write.*It holds \? placement groups/)).toBeVisible()
    fireEvent.input(screen.getByRole('slider', { name: 'Reweight, as a slider' }), { target: { value: '0.5' } })
    await waitFor(() => expect(weight()).toHaveValue(0.5))
    await press('Apply')
    await expect(await screen.findByRole('button', { name: 'Reweight osd.0 from 1 to 0.5' })).toBeVisible()
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
  },
}
export const ReweightBack: Story = {
  parameters: { app: { gateway: ceph({ osds: () => cephOsds({ osds: [osd(0, { reweight: 0.5 })] }) }) } },
  async play() {
    await waitFor(() => expect(weight()).toHaveValue(0.5))
    await userEvent.clear(weight())
    await userEvent.type(weight(), '0.8')
    await press('Apply')
    await expect(await screen.findByText(/until it holds 80% of its full share/)).toBeVisible()
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
    await userEvent.clear(weight())
    await userEvent.type(weight(), '1')
    await press('Apply')
    await expect(await screen.findByText(/until it holds its full share/)).toBeVisible()
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
  },
}

export const OtherActions: Story = {
  async play() {
    for (const [button, title, action] of [['Mark down', 'Mark osd.0 down', 'down'], ['Scrub', 'Scrub osd.0', 'scrub'], ['Deep scrub', 'Deep-scrub osd.0', 'deep-scrub']]) {
      await press(button)
      await press(title)
      await waitFor(() => expect(calls('ceph.osd.action').at(-1)).toEqual({ id: 0, action }))
    }
  },
}
/** Keep this one disk's data where it is while it is worked on. */
export const Noout: Story = {
  async play() {
    await press('Set noout')
    await userEvent.click(top().getByRole('button', { name: 'Cancel' }))
    await expect(calls('ceph.flag')).toHaveLength(0)
    await press('Set noout')
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2))
    await userEvent.click(top().getByRole('button', { name: 'Set noout' }))
    await waitFor(() => expect(calls('ceph.flag')).toEqual([{ flag: 'noout', enabled: true, osds: [0] }]))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear noout' })).toBeVisible(), { timeout: 5000 })
    await press('Clear noout')
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2))
    await userEvent.click(top().getByRole('button', { name: 'Clear noout' }))
    await waitFor(() => expect(calls('ceph.flag')[1].enabled).toBe(false))
  },
}
export const ActionRefused: Story = {
  parameters: { app: { gateway: { 'ceph.osd.action': fail(502, 'BadGateway', 'the Ceph dashboard did not answer') } } },
  async play() {
    await press('Scrub')
    await press('Scrub osd.0')
    await says('the Ceph dashboard did not answer')
  },
}

/** Slow, worn, and failing its own test. */
export const Failing: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({ osds: [promOsd(0, { commitLatencyMs: 118, applyLatencyMs: 118 })] }),
        detail: () => osdDetail({
          metadata: { rotational: '1', dbDevice: 'nvme0n1', deviceClass: null, memoryBytes: null },
          smart: {
            ATA_Example_SSD_EX0001: smart({ passed: false, temperatureC: 71, percentageUsed: 96, reallocatedSectors: 12, pendingSectors: 4, uncorrectable: 2, mediaErrors: 7, rotationRate: 7200, error: 'smartctl returned 4: a mandatory command failed' }),
            sdb: smart({ model: null, serial: null, firmware: null, passed: null, temperatureC: null, powerOnHours: null, percentageUsed: null, reallocatedSectors: null, pendingSectors: null, uncorrectable: null, rotationRate: null }),
          },
        }),
      }),
    },
  },
  async play() {
    await expect(await screen.findByText('SMART FAILED')).toBeVisible()
    await expect(screen.getByText('SMART unknown')).toBeVisible()
    await expect(screen.getByText('HDD, 7200 rpm')).toBeVisible()
    await expect(screen.getByText(/takes 118 ms to commit a write/)).toBeVisible()
    await expect(screen.getByText('bluestore, DB on nvme0n1')).toBeVisible()
  },
}

/** Nothing measured is not "SSD", "undefined" or "— ms". */
export const NothingKnown: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({ osds: [], history: undefined }),
        osds: () => cephOsds({ osds: [osd(0, { host: null, deviceClass: null, crushWeight: null, reweight: null, primaryAffinity: null, pgs: null, usedBytes: null, totalBytes: null, up: false })] }),
        detail: () => ({ metadata: {}, devices: [], smart: { sda: smart({ rotationRate: null }) } }),
      }),
    },
  },
  async play() {
    await expect(await screen.findByRole('dialog', { name: 'osd.0' })).toBeVisible()
    await screen.findByText('Example SSD 2TB')
    await expect(screen.getByRole('dialog')).not.toHaveTextContent(/undefined|NaN|— ms|SSD$/)
    await expect(screen.getByRole('button', { name: 'Mark down' })).toBeDisabled()
  },
}
export const WithoutSmart: Story = {
  parameters: { app: { gateway: ceph({ detail: () => ({ metadata: { rotational: '1' }, devices: [], smart: null }) }) } },
  async play() {
    await expect(await screen.findByText(/^No SMART data\./)).toBeVisible()
  },
}
/** The kind of disk when SMART does not say how fast it turns. */
export const TurningDisk: Story = {
  parameters: { app: { gateway: ceph({ detail: () => osdDetail({ metadata: { rotational: '1' }, smart: { ATA_Example_SSD_EX0001: smart({ rotationRate: null }) } }) }) } },
  async play() {
    await expect(await screen.findByText('HDD')).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'ceph.osd.detail': never, 'ceph.osds': never, 'ceph.status': never } } },
  async play() {
    await expect(await screen.findByText('Loading…')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Mark out' })).toBeNull()
  },
}
export const DetailFails: Story = {
  parameters: { app: { gateway: { 'ceph.osd.detail': fail(502, 'BadGateway', 'the Ceph dashboard did not answer') } } },
  async play() {
    await expect(await screen.findByText('Could not load the details of this disk')).toBeVisible()
    await press('Try again')
    await waitFor(() => expect(calls('ceph.osd.detail')).toHaveLength(2))
  },
}
export const WithoutDashboard: Story = {
  parameters: { app: { gateway: { 'ceph.osd.detail': fail(501, 'NotConfigured', 'the Ceph dashboard is not configured'), 'ceph.osds': () => ({ available: false, reason: 'not configured' }) } } },
  async play() {
    await expect(await screen.findByText(/which is not connected/)).toBeVisible()
    await expect(await screen.findByText(/Ceph no longer lists osd\.0/)).toBeVisible()
  },
}
/** Ceph does not say which flags are set: noout may be. */
export const FlagsNotKnown: Story = {
  parameters: { app: { gateway: ceph({ osds: () => cephOsds({ osds: [osd(0, { flags: null })] }) }) } },
  async play() {
    await expect(await screen.findByText('flags not known')).toBeVisible()
    await expect(screen.getByRole('button', { name: 'Set noout' })).toBeDisabled()
  },
}
export const LookingOnly: Story = {
  parameters: { app: { gateway: ceph({ osds: () => cephOsds({ manage: false, osds: [osd(0, { flags: ['noout'], in: false, usedBytes: GiB })] }) }) } },
  async play() {
    await expect(await screen.findByText('Managing OSDs needs permission to update nodes in Kubernetes.')).toBeVisible()
    await expect(screen.queryByRole('button', { name: /Mark/ })).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
