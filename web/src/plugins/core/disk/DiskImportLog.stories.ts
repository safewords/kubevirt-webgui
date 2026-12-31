import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { panel } from '@/test/story'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { workerPod } from '@/test/fixtures/disks'
import { ago, dataVolume, MINUTE, NAMESPACE, pvc, usualObjects } from '@/test/fixtures/objects'
import DiskImportLog from './DiskImportLog.vue'

const claim = pvc('arriving', { status: { phase: 'Pending' } })
const importing = (status: object = { phase: 'ImportInProgress', progress: '45.00%' }) => [...usualObjects(), claim, dataVolume('arriving', { status })]
const pods = () => [workerPod('importer-arriving', { metadata: { creationTimestamp: ago(5 * MINUTE) } }), workerPod('cdi-upload-arriving'), workerPod('importer-database-root')]
const long = (name: string) => Array.from({ length: 200 }, (_, i) => `I1230 ${name} ${i}: ${i / 2}%`).join('\n')
const logs = ({ params }: any) => long(params.name)

const meta = {
  title: 'Disk/DiskImportLog',
  component: DiskImportLog,
  render: panel(DiskImportLog, { kind: 'disk', name: 'arriving', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: () => [...importing(), ...pods()], gateway: { 'resource.logs': logs } } },
} satisfies Meta<typeof DiskImportLog>
export default meta
type Story = StoryObj<any>

const log = (pod: string) => screen.findByRole('region', { name: `Log of ${pod}` })
const button = (name: string) => screen.getByRole('button', { name })

/** The newest pod, at its end. Someone who scrolled up is left there. */
export const Default: Story = {
  async play() {
    const box = await log('importer-arriving')
    await waitFor(() => expect(box).toHaveTextContent('importer-arriving 199'))
    await waitFor(() => expect(box.scrollHeight - box.scrollTop - box.clientHeight).toBeLessThan(2))
    await expect(screen.getByText('ImportInProgress · 45.00%')).toBeVisible()
    await expect(within(screen.getByLabelText('Worker pod')).getAllByRole('option')).toHaveLength(2)
    box.scrollTop = 100
    await userEvent.click(button('Refresh'))
    await waitFor(() => expect(calls('resource.logs')).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(box.scrollTop).toBe(100)
    await userEvent.selectOptions(screen.getByLabelText('Worker pod'), 'cdi-upload-arriving')
    await waitFor(async () => expect(await log('cdi-upload-arriving')).toHaveTextContent('cdi-upload-arriving 0'))
    // One more pod does not change what is being read.
    theCluster().add(workerPod('importer-arriving-checkpoint'))
    await waitFor(() => expect(within(screen.getByLabelText('Worker pod')).getAllByRole('option')).toHaveLength(3))
    await expect(screen.getByLabelText('Worker pod')).toHaveValue('cdi-upload-arriving')
    // The pod went: back to the one that is left.
    theCluster().delete({ apiVersion: 'v1', resource: 'pods', namespace: NAMESPACE, name: 'cdi-upload-arriving' })
    await expect(await log('importer-arriving')).toBeVisible()
  },
}
/** It follows by itself while the disk fills, unless told not to. */
export const Following: Story = {
  parameters: { app: { objects: () => [...importing(), pods()[0]] } },
  async play() {
    await log('importer-arriving')
    await expect(screen.queryByLabelText('Worker pod')).toBeNull()
    await waitFor(() => expect(calls('resource.logs').length).toBeGreaterThan(1), { timeout: 6000 })
    await userEvent.click(button('Following'))
    const before = calls('resource.logs').length
    await new Promise((resolve) => setTimeout(resolve, 4500))
    await expect(calls('resource.logs')).toHaveLength(before)
    await userEvent.click(button('Paused'))
    await expect(button('Following')).toBeVisible()
  },
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 100))
const waiting: Record<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void }> = {}
/** A slow answer for one pod is never shown as another's. */
export const SlowAnswers: Story = {
  parameters: { app: { gateway: { 'resource.logs': ({ params }: any) => new Promise((resolve, reject) => (waiting[params.name] = { resolve, reject })) } } },
  async play() {
    await waitFor(() => expect(waiting['importer-arriving']).toBeTruthy())
    const pod = screen.getByLabelText('Worker pod')
    await userEvent.selectOptions(pod, 'cdi-upload-arriving')
    await waitFor(() => expect(waiting['cdi-upload-arriving']).toBeTruthy())
    waiting['cdi-upload-arriving'].resolve('the upload server')
    await expect(await screen.findByText('the upload server')).toBeVisible()
    waiting['importer-arriving'].resolve('the importer')
    await settled()
    await expect(screen.getByText('the upload server')).toBeVisible()
    // Not the last pod's text either, while this one's is on its way.
    await userEvent.selectOptions(pod, 'importer-arriving')
    await expect(screen.getByText('No output yet.')).toBeVisible()
    await waitFor(() => expect(calls('resource.logs')).toHaveLength(3))
    const slow = waiting['importer-arriving']
    await userEvent.selectOptions(pod, 'cdi-upload-arriving')
    await waitFor(() => expect(calls('resource.logs')).toHaveLength(4))
    slow.reject({ status: 500, code: 'InternalError', message: 'about the other pod' })
    await settled()
    await expect(screen.queryByText('about the other pod')).toBeNull()
    waiting['cdi-upload-arriving'].resolve('the upload server again')
    await expect(await screen.findByText('the upload server again')).toBeVisible()
  },
}
/** The names CDI gives its pods: by the claim, by its uid, or by who owns them. */
export const PodsOfEveryKind: Story = {
  parameters: { app: { objects: () => [
    ...importing(),
    workerPod('importer-arriving-checkpoint', { status: { phase: 'Succeeded' }, metadata: { creationTimestamp: null } }),
    workerPod(`importer-prime-${claim.metadata.uid}`, { metadata: { creationTimestamp: null } }),
    workerPod('owned', { metadata: { annotations: { 'cdi.kubevirt.io/storage.pod.phase': 'Running' }, ownerReferences: [{ apiVersion: 'v1', kind: 'PersistentVolumeClaim', name: 'arriving', uid: claim.metadata.uid }] } }),
    workerPod('not-owned', { metadata: { annotations: { 'cdi.kubevirt.io/storage.pod.phase': 'Running' } } }),
  ], gateway: { 'resource.logs': logs } } },
  async play() {
    const options = within(await screen.findByLabelText('Worker pod')).getAllByRole('option')
    await expect(options.map((o) => o.textContent)).toEqual(['owned (Running)', 'importer-arriving-checkpoint (Succeeded)', `importer-prime-${claim.metadata.uid} (Running)`])
  },
}
export const LogFails: Story = {
  parameters: { app: { gateway: { 'resource.logs': fail(400, 'BadRequest', 'container "importer" in pod "importer-arriving" is waiting to start: ContainerCreating') } } },
  play: async () => expect(await screen.findByText(/is waiting to start/)).toBeVisible(),
}
export const Finished: Story = {
  parameters: { app: { objects: () => importing({ phase: 'Succeeded', progress: 'N/A' }) } },
  async play() {
    await expect(await screen.findByText(/the import finished and CDI removed it/)).toBeVisible()
    await expect(button('Refresh')).toBeDisabled()
    await expect(button('Following')).toBeDisabled()
  },
}
export const NotStarted: Story = {
  parameters: { app: { objects: () => importing({ phase: 'WaitForFirstConsumer', progress: null }) } },
  play: async () => expect(await screen.findByText(/No importer pod is running \(phase WaitForFirstConsumer\)/)).toBeVisible(),
}
export const NoPhaseYet: Story = {
  parameters: { app: { objects: () => importing(null as any) } },
  play: async () => expect(await screen.findByText('No importer pod is running.')).toBeVisible(),
}
export const Loading: Story = { parameters: { app: { gateway: { 'watch pods': never } } } }
export const NothingImported: Story = {
  args: { on: { kind: 'disk', name: 'no-such-disk', namespace: NAMESPACE } },
  play: async () => expect(await screen.findByText(/was not created by a DataVolume/)).toBeVisible(),
}
/** "No importer pod" is not said to someone who may not see them. */
export const NoPermission: Story = {
  parameters: { app: { objects: () => [...importing(), ...pods()], denied: ['list pods'] } },
  async play() {
    await expect(await screen.findByText('You may not see the worker pods')).toBeVisible()
    await expect(screen.queryByText(/No importer pod/)).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, play: async () => void (await log('importer-arriving')) }
