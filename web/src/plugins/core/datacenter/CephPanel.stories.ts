import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, waitFor } from 'storybook/test'
import { ceph, cephHistory, cephOsds, cephStatus, degradedOsds, degradedStatus, notConfigured, PiB, promOsd, unreachable } from '@/test/fixtures/ceph'
import { press, screenOf } from '@/test/fixtures/datacenter'
import { calls, fail, never } from '@/test/gateway'
import CephPanel from './CephPanel.vue'

const meta = {
  title: 'Datacenter/CephPanel',
  component: CephPanel,
  render: screenOf(CephPanel),
  parameters: { layout: 'fullscreen', app: { gateway: ceph() } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Ceph is healthy' })).toBeVisible()
    await expect(canvas.getByText('100.0%')).toBeVisible()
    await expect(canvas.getByText('33.3%')).toBeVisible()
    await press('Show the OSDs')
    await expect(await canvas.findByRole('heading', { name: 'heron' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'OSDs' })).toHaveAttribute('aria-pressed', 'true')
    await press('Pools')
    await expect(await canvas.findByRole('heading', { name: 'vm-disks' })).toBeVisible()
    await press('Kubernetes')
    await expect(await canvas.findByRole('heading', { name: 'Storage classes on Ceph' })).toBeVisible()
    const before = calls('ceph.status').length
    await press('Refresh')
    await waitFor(() => expect(calls('ceph.status').length).toBeGreaterThan(before))
  },
}

/** A machine is off. The panel says what that means before what Ceph calls it. */
export const Degraded: Story = {
  parameters: { app: { gateway: ceph({ status: degradedStatus, osds: degradedOsds }) } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Data is available, with reduced redundancy' })).toBeVisible()
    await expect(canvas.getByText(/2 OSDs are down \(on plover\)/)).toBeVisible()
    await expect(canvas.getByText(/raised only by the housekeeping below/)).toBeVisible()
    await expect(canvas.getByText('98.3%')).toBeVisible()
    await expect(canvas.getByText(/recovering 61 MiB\/s/)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'OSDs 2 down' })).toBeVisible()
    await expect(canvas.getByRole('img', { name: /active\+undersized\+degraded 41/ })).toBeVisible()
  },
}

/** Three copies in a million is not nothing, and an error about data is not housekeeping. */
export const Damaged: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({
          health: { status: 'HEALTH_ERR', checks: [{ name: 'PG_DAMAGED', severity: 'HEALTH_ERR' }, { name: 'RECENT_CRASH', severity: 'HEALTH_WARN' }, { name: 'SOME_NEW_CHECK_WITH_A_VERY_LONG_NAME_INDEED', severity: 'HEALTH_WARN' }] },
          objects: { degraded: 3, unfound: 0, misplaced: 0, copies: 1_260_000, total: 420_000 },
          capacity: { totalBytes: 100 * PiB, usedBytes: 74 * PiB },
          pgs: { total: 193, states: { clean: 190 } },
        }),
        osds: () => cephOsds({ pgStatuses: { 'active+clean': 180, 'active+clean+inconsistent': 2, 'active+recovering': 5, 'unknown': 1, 'active+undersized': 3 } }),
      }),
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Some copies of data are damaged' })).toBeVisible()
    await expect(canvas.getByText('99.9%')).toBeVisible()
    await expect(canvas.getByText('74.0%')).toBeVisible()
    await expect(canvas.queryByText(/raised only by the housekeeping/)).toBeNull()
  },
}

/** A cluster made this minute: no pools, no disks, nothing to divide by. */
export const BrandNew: Story = {
  parameters: {
    app: {
      gateway: ceph({
        status: () => cephStatus({ health: { status: 'HEALTH_WARN', checks: [] }, objects: { degraded: 0, copies: 0 }, capacity: { totalBytes: 0, usedBytes: 0 }, osds: [], mons: [], pools: [], pgs: { total: 0, states: {} }, history: undefined, source: undefined }),
        osds: () => cephOsds({ osds: [], hosts: [], pgStatuses: null, scrubStatus: null }),
      }),
    },
  },
  async play({ canvas, canvasElement }) {
    await expect(await canvas.findByText('nothing is stored yet')).toBeVisible()
    await expect(canvas.getByText('Nothing to show yet.')).toBeVisible()
    await expect(canvasElement).not.toHaveTextContent(/NaN|Infinity|undefined/)
    await press('OSDs')
    await expect(await canvas.findByText('Ceph reports no OSDs.')).toBeVisible()
    await press('Pools')
    await expect(await canvas.findByText('Ceph reports no pools.')).toBeVisible()
  },
}

/** More used than there is, and disks that all answer slowly. */
export const Overfull: Story = {
  parameters: { app: { gateway: ceph({ status: () => cephStatus({ capacity: { totalBytes: 24, usedBytes: 25 }, osds: [promOsd(0, { commitLatencyMs: 90 })], history: cephHistory({}, 40), pgs: { total: 10, states: {} } }), osds: () => cephOsds({ pgStatuses: {} }) }) } },
  async play({ canvas, canvasElement }) {
    await expect(await canvas.findByText('1 slow')).toBeVisible()
    await expect(canvasElement.querySelector('main')!.scrollWidth).toBeLessThanOrEqual(canvasElement.querySelector('main')!.clientWidth)
  },
}

export const NotConnected: Story = {
  parameters: { app: { gateway: { 'ceph.status': () => notConfigured, 'ceph.osds': () => ({ available: false, reason: 'not configured' }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Cluster health is not connected')).toBeVisible()
    await press('Kubernetes')
    await expect(canvas.queryByText('Cluster health is not connected')).toBeNull()
  },
}
/** Its managers do not answer. Nothing is shown as zero. */
export const Unreachable: Story = {
  parameters: { app: { gateway: { 'ceph.status': () => unreachable, 'ceph.osds': () => ({ available: false, reason: 'could not connect', manage: true }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load figures from Ceph')).toBeVisible()
    await expect(canvas.getByRole('heading', { name: 'Ceph’s state is not known' })).toBeVisible()
    await expect(canvas.queryByText('Data redundancy')).toBeNull()
    await press('Try again')
    await waitFor(() => expect(calls('ceph.status')).toHaveLength(2))
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'ceph.status': never, 'ceph.osds': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'ceph.status': fail(500, 'InternalError', 'the server is shutting down'), 'ceph.osds': fail(500, 'InternalError', 'the server is shutting down') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the state of Ceph')).toBeVisible()
    await press('Try again')
    await waitFor(() => expect(calls('ceph.status')).toHaveLength(2))
  },
}
/** It opens where it was left, and not on a tab that no longer exists. */
export const RemembersTheTab: Story = {
  beforeEach: () => localStorage.setItem('ceph-panel-tab', 'pools'),
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Pools' })).toBeVisible()
  },
}
export const UnknownTab: Story = {
  beforeEach: () => localStorage.setItem('ceph-panel-tab', 'crush-map'),
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { name: 'Ceph is healthy' })).toBeVisible()
  },
}
/** A browser that keeps nothing still shows the panel. */
export const WithoutStorage: Story = {
  beforeEach() {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    const { getItem, setItem } = Storage.prototype
    Object.assign(Storage.prototype, { getItem: refuse, setItem: refuse })
    return () => void Object.assign(Storage.prototype, { getItem, setItem })
  },
  async play({ canvas }) {
    await press('Pools')
    await expect(await canvas.findByRole('heading', { name: 'Pools' })).toBeVisible()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, parameters: { app: { gateway: ceph({ status: degradedStatus, osds: degradedOsds }) } } }
