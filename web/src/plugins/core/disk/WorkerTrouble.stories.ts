import { ref } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { calls, fail, never } from '@/test/gateway'
import { failingImport, healthy } from '@/test/fixtures/disks'
import { condition, dataVolume, NAMESPACE } from '@/test/fixtures/objects'
import type { KObject } from '@/api/types'
import WorkerTrouble from './WorkerTrouble.vue'

const failing = (name = 'arriving', restarts = 4) => dataVolume(name, { status: { phase: 'ImportInProgress', restartCount: restarts } })
const shown = ref<KObject | null>(null)
const meta = {
  title: 'Disk/WorkerTrouble',
  component: WorkerTrouble,
  args: { dataVolume: failing() },
  parameters: { app: { gateway: { 'datavolume.diagnose': failingImport } } },
  render: (args) => {
    shown.value = args.dataVolume ?? null
    return { components: { WorkerTrouble }, setup: () => ({ shown }), template: '<WorkerTrouble :data-volume="shown" />' }
  },
} satisfies Meta<typeof WorkerTrouble>
export default meta
type Story = StoryObj<typeof meta>

/** The pod's last words, where it ran, and what helps. */
export const Default: Story = {
  async play() {
    await expect(await screen.findByText(/keeps failing \(4 restarts\)/)).toBeVisible()
    await expect(screen.getByText(/got 404/)).toBeVisible()
    await expect(screen.getByText(/Check the URL/)).toBeVisible()
    await expect(calls('datavolume.diagnose')).toEqual([{ namespace: NAMESPACE, name: 'arriving' }])
    // Again: the last reason stays until there is a newer one.
    shown.value = failing('arriving', 5)
    await waitFor(() => expect(calls('datavolume.diagnose')).toHaveLength(2))
    await expect(screen.getByText(/got 404/)).toBeVisible()
    // It got there after all.
    shown.value = dataVolume('arriving')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  },
}
export const WithoutAHint: Story = {
  parameters: { app: { gateway: { 'datavolume.diagnose': () => ({ trouble: { pod: 'importer-arriving', node: 'kestrel', restarts: 1, message: 'a-very-long-word-'.repeat(20), hint: null } }) } } },
  globals: { viewport: { value: 'phone320' } },
  play: async () => expect(await screen.findByText(/keeps failing \(1 restart\)/)).toBeVisible(),
}
/** Another disk, whose reason is not known yet: the first one's is not shown for it. */
let answer: (value: unknown) => void
export const AnotherDisk: Story = {
  parameters: { app: { gateway: { 'datavolume.diagnose': (ask: any) => (ask.params.name === 'arriving' ? failingImport(ask) : new Promise((resolve) => (answer = resolve))) } } },
  async play() {
    await screen.findByText(/got 404/)
    shown.value = failing('second', 1)
    await waitFor(() => expect(screen.queryByText(/got 404/)).toBeNull())
    await expect(screen.getByText(/has restarted 1 time\./)).toBeVisible()
    await waitFor(() => expect(calls('datavolume.diagnose')).toHaveLength(2))
    shown.value = failing('arriving')
    await screen.findByText(/got 404/)
    answer({ trouble: { pod: 'importer-second', node: 'heron', restarts: 1, message: 'no space left on device' } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(screen.queryByText(/no space left/)).toBeNull()
    await expect(screen.getByText(/got 404/)).toBeVisible()
  },
}
/** Someone who may not read pods still learns that it is stuck. */
export const NoPermission: Story = {
  parameters: { app: { gateway: { 'datavolume.diagnose': fail(403, 'Forbidden', 'you may not read pods') } } },
  play: async () => expect(await screen.findByText(/Its worker pod has restarted 4 times. The Import Log/)).toBeVisible(),
}
export const Loading: Story = { parameters: { app: { gateway: { 'datavolume.diagnose': never } } }, play: async () => expect(screen.getByText('CDI is retrying this disk')).toBeVisible() }
export const DoesNotStart: Story = {
  args: { dataVolume: dataVolume('arriving', { status: { phase: 'ImportScheduled', conditions: [condition('Running', 'False', 'ImagePullBackOff')] } }) },
  parameters: { app: { gateway: { 'datavolume.diagnose': healthy } } },
  play: async () => expect(await screen.findByText(/Its worker pod does not start/)).toBeVisible(),
}
const quiet = async () => expect(screen.queryByRole('alert')).toBeNull()
export const NoTrouble: Story = { args: { dataVolume: dataVolume('arriving', { status: { phase: 'ImportInProgress', conditions: null } }) }, play: quiet }
export const NoDataVolume: Story = { args: { dataVolume: null }, play: quiet }
