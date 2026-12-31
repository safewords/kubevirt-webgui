import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, reactive } from 'vue'
import { expect, waitFor } from 'storybook/test'
import { calls, never, type Asked } from '@/test/gateway'
import MigrationProgress from './MigrationProgress.vue'

const GIB = 1024 ** 3
const MIB = 1024 ** 2
const moving = (transfer?: object, rest: object = {}) => ({ migrating: true, sourceNode: 'heron', targetNode: 'kestrel', mode: 'PreCopy', transfer, ...rest })
const sample = { total: 4 * GIB, processed: 3.2 * GIB, remaining: 1 * GIB, transferRate: 240 * MIB, dirtyRate: 12 * MIB, sampledAt: 1 }
const answering = (event: object) => ({ app: { gateway: { 'migration.progress': ({ emit }: Asked) => emit(event) } } })

const meta = {
  title: 'Common/MigrationProgress',
  component: MigrationProgress,
  args: { namespace: 'virtual-machines', name: 'web-1' },
  parameters: answering(moving(sample)),
  render: (args) => () => h('main', { class: 'max-w-xl' }, [h('h1', { class: 'sr-only' }, 'web-1'), h(MigrationProgress, args)]),
} satisfies Meta<typeof MigrationProgress>
export default meta
type Story = StoryObj<typeof meta>

export const Copying: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByRole('progressbar', { name: 'Memory of web-1 copied' })).toHaveAttribute('aria-valuenow', '75'))
    await expect(canvas.getByText('heron → kestrel · PreCopy')).toBeVisible()
    await expect(canvas.getByText('3.0 GiB of 4.0 GiB · 240.0 MiB/s')).toBeVisible()
    await expect(canvas.getByText('Remaining 1.0 GiB')).toBeVisible()
    await expect(canvas.getByText('Sent 3.2 GiB')).toBeVisible()
  },
}

/** The guest writes memory faster than it can be sent. It says what to do about it. */
export const WillNotFinish: Story = {
  parameters: answering(moving({ ...sample, dirtyRate: 400 * MIB })),
  play: ({ canvas }) => waitFor(() => expect(canvas.getByText(/That is faster than the transfer/)).toBeVisible()),
}

/** Nowhere to go yet, and nothing measured. */
export const Starting: Story = {
  parameters: answering(moving(undefined, { targetNode: null, mode: null })),
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByText('heron → choosing a node')).toBeVisible())
    await expect(canvas.getByText('waiting for the first sample…')).toBeVisible()
    await expect(canvas.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  },
}

export const FiguresUnavailable: Story = {
  parameters: answering(moving(undefined, { unavailable: 'virt-handler on heron does not answer' })),
  play: ({ canvas }) => waitFor(() => expect(canvas.getByText('Transfer figures unavailable: virt-handler on heron does not answer')).toBeVisible()),
}

/** The rate is not known yet. */
export const FewFigures: Story = { parameters: answering(moving({ total: 0, remaining: 0, transferRate: 0 })) }

export const NotMigrating: Story = {
  parameters: answering({ migrating: false }),
  play: ({ canvas }) => expect(canvas.queryByRole('progressbar')).toBeNull(),
}
export const Waiting: Story = { parameters: { app: { gateway: { 'migration.progress': never } } }, play: ({ canvas }) => expect(canvas.queryByRole('progressbar')).toBeNull() }

/** Without the permission the reason is there, where silence would look like a migration that hangs. */
export const Refused: Story = {
  parameters: { app: { gateway: { 'migration.progress': ({ end }: Asked) => end({ status: 403, code: 'Forbidden', message: 'you may not read pods in the namespace "kubevirt"' }) } } },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByText('Transfer figures unavailable: you may not read pods in the namespace "kubevirt"')).toBeVisible()),
}
export const Ended: Story = {
  parameters: { app: { gateway: { 'migration.progress': ({ emit, end }: Asked) => (emit(moving(sample)), end()) } } },
  play: ({ canvas }) => waitFor(() => expect(canvas.getByRole('progressbar')).toBeVisible()),
}

/** In a table: a bar, a share and the rate. */
export const Compact: Story = {
  args: { compact: true },
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByText('75%')).toBeVisible())
    await expect(canvas.getByText('240.0 MiB/s')).toBeVisible()
  },
}
export const CompactStarting: Story = { args: { compact: true }, parameters: answering(moving()), play: ({ canvas }) => waitFor(() => expect(canvas.getByText('…')).toBeVisible()) }

const shown = reactive({ name: 'web-1' })
/** Another machine is shown in the same place: nothing of the first one is left. */
export const AnotherMachine: Story = {
  parameters: { app: { gateway: { 'migration.progress': ({ params, emit }: Asked) => params.name === 'web-1' && emit(moving(sample)) } } },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, shown.name), h(MigrationProgress, { ...args, name: shown.name })]),
  async play({ canvas }) {
    shown.name = 'web-1'
    await waitFor(() => expect(canvas.getByRole('progressbar')).toBeVisible())
    shown.name = 'database'
    await waitFor(() => expect(canvas.queryByRole('progressbar')).toBeNull())
    await expect(calls('migration.progress').at(-1)).toEqual({ namespace: 'virtual-machines', name: 'database' })
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
