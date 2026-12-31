import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { condition, NAMESPACE, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { INSTANCE } from '@/test/fixtures/machines'
import { calls, fail, never, theCluster, type Answer } from '@/test/gateway'
import { panel } from '@/test/story'
import VmGuestAgent from './VmGuestAgent.vue'

const GiB = 1024 ** 3
const os = (name: string, rest: object = {}) => ({ ok: true, data: { hostname: name, timezone: 'UTC, 0', guestAgentVersion: '9.2.0', fsFreezeStatus: 'thawed', os: { prettyName: 'Debian GNU/Linux 13 (trixie)', version: '13', kernelRelease: '6.12.48-amd64', machine: 'x86_64' }, ...rest } })
const list = (...items: object[]) => ({ ok: true, data: { items } })
const answer = (name = 'web-1') => ({
  os: os(name),
  users: list({ userName: 'ada', loginTime: 1767000000.5 }, { userName: 'bob', domain: 'EXAMPLE' }),
  filesystems: list({ diskName: 'vda1', mountPoint: '/', fileSystemType: 'ext4', usedBytes: 12 * GiB, totalBytes: 40 * GiB, disk: [{ serial: 'root-01' }] }, { diskName: 'vda15', mountPoint: '/boot/efi', fileSystemType: 'vfat', totalBytes: GiB }, { diskName: 'sr0', mountPoint: '/media', fileSystemType: 'iso9660' }),
})

const meta = {
  title: 'Virtual machine/VmGuestAgent',
  component: VmGuestAgent as never,
  render: panel(VmGuestAgent, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { gateway: { 'vm.guest': () => answer() } } },
} satisfies Meta
export default meta
type Story = StoryObj

const withStatus = (status: object) => () => [vm('web-1'), vmi('web-1', { status })]

export const Connected: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('ada')).toBeVisible()
    await expect(canvas.getByText('12.0 GiB of 40.0 GiB')).toBeInTheDocument()
    await expect(canvas.getByText('0 B of 1.0 GiB')).toBeInTheDocument()
    await expect(canvas.getByText(/vda1 \(root-01\)/)).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(calls('vm.guest')).toHaveLength(2))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Refresh' })).toBeEnabled())
  },
}

/** An agent may leave out most of it. */
export const LittleKnown: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: withStatus({ conditions: [condition('AgentConnected'), condition('UnsupportedAgent')], interfaces: [{}, { name: 'lan', ipAddress: '10.42.1.21', linkState: 'down' }] }),
      gateway: { 'vm.guest': () => ({ os: { ok: true, data: { fsFreezeStatus: 'frozen', os: { name: 'Debian', versionId: '13' } } }, users: { ok: true, data: null }, filesystems: { ok: false, error: 'the command is disabled in the guest' } }) },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('frozen')).toBeVisible()
    await expect(canvas.getByText('Nobody is logged in')).toBeInTheDocument()
    await expect(canvas.getByText('the command is disabled in the guest')).toBeInTheDocument()
    await expect(canvas.getByText('This guest agent version is not supported.')).toBeVisible()
    await expect(canvas.getByText('10.42.1.21')).toBeInTheDocument()
  },
}

export const AlmostNothing: Story = {
  parameters: {
    app: {
      objects: withStatus({ interfaces: null, conditions: [condition('AgentConnected'), condition('UnsupportedAgent', 'True', '', 'It is from 2014.')] }),
      gateway: { 'vm.guest': () => ({ os: { ok: true, data: {} }, users: { ok: true, data: {} }, filesystems: { ok: true, data: null } }) },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('thawed')).toBeVisible()
    await expect(canvas.getByText('It is from 2014.')).toBeVisible()
    await expect(canvas.getByText('No filesystems reported')).toBeInTheDocument()
    await expect(canvas.getByText('No interfaces reported')).toBeInTheDocument()
  },
}

/** What was said before a restart, or arrives after it, is not about this guest. */
export const Restarted: Story = {
  parameters: {
    app: {
      gateway: {
        'vm.guest': (() => {
          const nth = calls('vm.guest').length
          if (nth === 1) return answer('before')
          // The second is slow to answer, and overtaken by the third.
          if (nth === 2) return new Promise((done) => setTimeout(() => done(answer('too-late')), 300))
          return answer('after')
        }) as Answer,
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('before')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }))
    const { spec, status } = theCluster().get(INSTANCE)
    theCluster().delete(INSTANCE)
    await expect(await canvas.findByText('The VM is not running')).toBeVisible()
    theCluster().add(vmi('web-1', { metadata: { uid: 'the-next-one' }, spec, status }))
    await expect(await canvas.findByText('after')).toBeVisible()
    await new Promise((done) => setTimeout(done, 350))
    await expect(canvas.getByText('after')).toBeVisible()
    await expect(canvas.queryByText('before')).toBeNull()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'vm.guest': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

/** One failure, then it works. */
export const NotLoaded: Story = {
  parameters: { app: { gateway: { 'vm.guest': ((request) => (calls('vm.guest').length === 1 ? (fail(503, 'Unavailable', 'the guest did not answer in time') as any)(request) : answer())) as Answer } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load what the guest reports')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(await canvas.findByText('ada')).toBeVisible()
    await expect(canvas.queryByText(/Could not load/)).toBeNull()
  },
}

export const NotConnected: Story = {
  parameters: { app: { objects: withStatus({ conditions: [] }) } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The guest agent is not connected')).toBeVisible()
    await expect(calls('vm.guest')).toEqual([])
  },
}

export const Stopped: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1')] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('The VM is not running')).toBeVisible()
  },
}
