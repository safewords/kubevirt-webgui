import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { panel } from '@/test/story'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { dataImportCron, dataSource, GIB, image } from '@/test/fixtures/disks'
import { ago, dataVolume, DAY, HOUR, MINUTE, namespace, pvc, stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { dialogState } from '@/services/dialogs'
import { imageNamespace } from './helpers'
import { uploads, type UploadJob } from './uploads'
import ImagesPanel from './ImagesPanel.vue'

const typed = (type: 'iso' | 'disk') => ({ metadata: { labels: { 'kubevirt-webgui/image-type': type } } })
const importing = (phase: string, progress: string) => ({ metadata: { creationTimestamp: ago(3 * MINUTE) }, status: { phase, progress } })
const library = () => [
  ...usualObjects(),
  namespace('images'),
  ...image('debian', 'disk', '30Gi', { metadata: { creationTimestamp: ago(40 * DAY) } }),
  ...image('installer', 'iso', '3Gi', { metadata: { creationTimestamp: ago(5 * HOUR) } }),
  dataVolume('arriving', { ...typed('iso'), ...{ metadata: { ...typed('iso').metadata, ...importing('', '').metadata } }, status: importing('ImportInProgress', '45.50%').status }, 'images'),
  dataVolume('waiting', { ...typed('disk'), status: null, spec: { source: { upload: {}, http: null }, storage: { storageClassName: null, resources: null } } }, 'images'),
  dataVolume('broken', { metadata: { ...typed('disk').metadata, annotations: { 'kubevirt-webgui/file-name': 'server.vmdk' } }, status: { phase: 'Failed', progress: 'N/A' }, spec: { source: { upload: {}, http: null } } }, 'images'),
  dataVolume('from-a-registry', { ...typed('disk'), spec: { source: { http: null, registry: { url: 'docker://quay.io/containerdisks/debian:13' } }, storage: null, pvc: { storageClassName: 'archive' } } }, 'images'),
  dataVolume('copied', { ...typed('disk'), spec: { source: { http: null, pvc: { namespace: 'lab', name: 'gpu-trial-root' } } } }, 'images'),
  dataVolume('from-golden', { ...typed('disk'), spec: { source: null, sourceRef: { kind: 'DataSource', name: 'fedora' } } }, 'images'),
  dataVolume('from-golden-elsewhere', { ...typed('disk'), spec: { source: null, sourceRef: { kind: 'DataSource', namespace: 'lab', name: 'fedora' } } }, 'images'),
  dataVolume('blank', { metadata: { ...typed('disk').metadata, annotations: { 'kubevirt-webgui/source': 'blank' } }, spec: { source: { http: null, blank: {} } } }, 'images'),
  dataVolume('unknown', { ...typed('disk'), spec: { source: { http: null } } }, 'images'),
  stoppedVm('from-debian', { spec: { dataVolumeTemplates: [{ metadata: { name: 'from-debian-rootdisk' }, spec: { source: { pvc: { namespace: 'images', name: 'debian' } } } }] } }),
  pvc('fedora-current', { status: { capacity: { storage: '25Gi' } } }, 'images'),
  dataSource('fedora'),
  dataSource('centos', { snapshot: { namespace: 'images', name: 'centos-2026-12' } }),
  dataSource('gone', {}, 'False'),
  { ...dataSource('new'), status: undefined },
  dataImportCron('fedora'),
  dataImportCron('centos', { spec: { managedDataSource: null, importsToKeep: null, template: { spec: { source: { registry: null, http: { url: 'https://images.example.com/centos.qcow2' } } } } }, status: { lastImportTimestamp: ago(3 * HOUR) } }),
  dataImportCron('never', { spec: { template: null }, status: null }),
]

const job = (extra: Partial<UploadJob>): UploadJob => ({ id: Math.random(), fileName: 'installer.iso', namespace: 'images', name: 'installer', total: 3 * GIB, sent: 0, status: 'starting', startedAt: Date.now(), rate: 0, ...extra })

const meta = {
  title: 'Create/ImagesPanel',
  component: ImagesPanel,
  render: panel(ImagesPanel, { kind: 'datacenter' }),
  parameters: { layout: 'fullscreen', app: { objects: library } },
  beforeEach: () => {
    imageNamespace.value = 'images'
    return () => void uploads.jobs.splice(0)
  },
} satisfies Meta<typeof ImagesPanel>
export default meta
type Story = StoryObj<any>

const images = () => within(screen.getByRole('region', { name: 'Images' }))
const row = (name: string) => images().findByRole('row', { name: new RegExp(`^${name} `) })
const names = (table: string) => within(screen.getByRole('region', { name: table })).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent!.trim())
/** A message in the corner; it fades in. */
const said = (text: string | RegExp) => waitFor(() => expect(screen.getByText(text)).toBeVisible())
const last = () => dialogState.stack.at(-1)!.props as any

export const Default: Story = {
  async play() {
    await expect(await row('arriving')).toHaveTextContent('45.50%')
    await expect(images().getByRole('progressbar', { name: 'Import of arriving' })).toHaveAttribute('aria-valuenow', '46')
    await expect(await row('waiting')).toHaveTextContent('Pending')
    await expect(await row('broken')).toHaveTextContent('upload: server.vmdk')
    await expect(await row('from-golden')).toHaveTextContent('DataSource images/fedora')
    await expect(images().getByRole('button', { name: 'Create VM from arriving' })).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('region', { name: 'Scheduled imports' })).toHaveTextContent('2d 1h ago'))
    await expect(screen.getByRole('button', { name: 'Create VM from gone' })).toBeDisabled()
  },
}

/** By age, not by the letters of "5h" and "40d". */
export const SortedByAge: Story = {
  async play() {
    await row('debian')
    await userEvent.click(images().getByRole('button', { name: 'Age' }))
    const order = names('Images')
    await expect([order[0], order.at(-2), order.at(-1)]).toEqual(['debian', 'installer', 'arriving'])
    await waitFor(() => screen.getByRole('region', { name: 'Scheduled imports' }))
    const crons = within(screen.getByRole('region', { name: 'Scheduled imports' }))
    await userEvent.click(crons.getByRole('button', { name: 'Last import' }))
    await expect(names('Scheduled imports')).toEqual(['images/fedora', 'images/centos', 'images/never'])
  },
}

/** An image opens as the disk it is. */
export const OpenAnImage: Story = {
  async play({ canvasElement }: any) {
    await row('debian')
    await userEvent.click(images().getByRole('button', { name: 'debian' }))
    await expect(canvasElement).toBeTruthy()
  },
}

export const CreateAVm: Story = {
  async play() {
    await row('debian')
    const from = async (name: string) => {
      await userEvent.click(await screen.findByRole('button', { name: `Create VM from ${name}` }))
      const { preset } = last()
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
      return preset
    }
    await waitFor(() => expect(images().getByRole('row', { name: /^debian/ })).toHaveTextContent('30 GiB'))
    await expect(await from('debian')).toEqual({ source: 'clone', clone: { kind: 'pvc', namespace: 'images', name: 'debian', sizeGib: 30 } })
    await expect(await from('installer')).toEqual({ source: 'iso', iso: { namespace: 'images', name: 'installer', sizeGib: 3 } })
    // As large as the image is, not a guess.
    await expect(await from('fedora')).toEqual({ source: 'clone', clone: { kind: 'datasource', namespace: 'images', name: 'fedora', sizeGib: 25 } })
    await expect((await from('centos')).clone.sizeGib).toBe(0)
  },
}

export const AddAnImage: Story = {
  async play() {
    for (const [button, title] of [['Download from URL', 'Download image from URL'], ['Upload', 'Upload image']]) {
      await userEvent.click(screen.getByRole('button', { name: button }))
      await expect(await screen.findByRole('dialog', { name: title })).toBeVisible()
      await expect(screen.getByLabelText(/^Namespace/)).toHaveValue('images')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    }
  },
}

/** The dialog names who used it; the claim goes too when CDI left it. */
export const RemoveAnImage: Story = {
  async play() {
    await row('debian')
    await userEvent.click(images().getByRole('button', { name: 'Remove debian' }))
    const question = within(await screen.findByRole('dialog', { name: 'Remove image debian' }))
    await expect(question.getByText(/VMs created from it keep their own copies: from-debian/)).toBeVisible()
    await userEvent.click(question.getByRole('button', { name: 'Cancel' }))
    await expect(calls('resource.delete')).toEqual([])
    await userEvent.click(images().getByRole('button', { name: 'Remove debian' }))
    await userEvent.type(await screen.findByLabelText('Type debian to confirm'), 'debian')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(images().queryByRole('row', { name: /^debian/ })).toBeNull())
    await expect(calls('resource.delete').map((c) => c.resource)).toEqual(['datavolumes', 'persistentvolumeclaims'])
  },
}

const removeWith = async (name: string) => {
  await row(name)
  await userEvent.click(images().getByRole('button', { name: `Remove ${name}` }))
  await userEvent.type(await screen.findByLabelText(`Type ${name} to confirm`), name)
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
}
export const RemoveWithoutAClaim: Story = {
  async play() {
    await removeWith('waiting')
    await said('Remove image waiting')
    await waitFor(() => expect(images().queryByRole('row', { name: /^waiting/ })).toBeNull())
  },
}
export const RemoveRefused: Story = {
  parameters: { app: { objects: library, denied: ['delete persistentvolumeclaims'] } },
  async play() {
    await removeWith('debian')
    await said(/cannot delete resource "persistentvolumeclaims"/)
  },
}

export const Empty: Story = {
  parameters: { app: { objects: usualObjects } },
  async play() {
    await expect(await screen.findByText(/No images yet/)).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: 'Create it' }))
    await waitFor(() => expect(screen.queryByText(/does not exist yet/)).toBeNull())
    await expect(theCluster().get({ apiVersion: 'v1', resource: 'namespaces', name: 'images' }).metadata.labels).toEqual({ 'kubevirt-webgui/purpose': 'images' })
  },
}

/** Only a real name can be made a namespace. */
export const LibraryNamespace: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'resource.create': fail(500, 'InternalError', 'etcdserver: no leader') } } },
  async play() {
    const field = screen.getByLabelText('Library namespace')
    await screen.findByRole('button', { name: 'Create it' })
    await userEvent.clear(field)
    await userEvent.type(field, 'My images')
    await expect(field).toHaveAccessibleDescription(/lowercase letters/)
    await expect(screen.queryByRole('button', { name: 'Create it' })).toBeNull()
    await userEvent.clear(field)
    await userEvent.type(field, 'pictures')
    await userEvent.click(await screen.findByRole('button', { name: 'Create it' }))
    await said('etcdserver: no leader')
    await expect(screen.getByRole('button', { name: 'Create it' })).toBeEnabled()
  },
}

let listFails = false
/** The namespace was made, though the list could not be read again. */
export const NamespaceListFails: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'cluster.namespaces': () => (listFails ? Promise.reject({ status: 503, code: 'Unavailable', message: 'later' }) : { canList: true, namespaces: [{ name: 'lab' }] }) } } },
  beforeEach: () => () => void (listFails = false),
  async play() {
    await screen.findByRole('button', { name: 'Create it' })
    listFails = true
    await userEvent.click(await screen.findByRole('button', { name: 'Create it' }))
    await said('Create namespace images')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create it' })).toBeEnabled())
  },
}

export const NoPermission: Story = {
  parameters: { app: { objects: usualObjects, denied: ['list datavolumes', 'list datasources', 'list dataimportcrons', 'create namespaces'] } },
  async play() {
    await expect(await screen.findByText('You may not see the images')).toBeVisible()
    await expect(await screen.findByText('You may not see the golden images')).toBeVisible()
    await waitFor(() => expect(document.querySelector('#kve-image-ns-note')).toHaveTextContent(/Ask an administrator/))
  },
}

let down = true
export const Failed: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'watch datavolumes': ({ emit, end }: any) => (down ? end({ status: 503, code: 'Unavailable', message: 'etcdserver: request timed out' }) : emit({ type: 'SYNC', items: image('debian', 'disk').slice(0, 1) })) } } },
  async play() {
    down = true
    await screen.findByText('Could not load the images')
    down = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await expect(await row('debian')).toBeVisible()
  },
}

/** Every moment of an upload. */
export const Uploads: Story = {
  beforeEach: () => {
    uploads.jobs.push(
      job({ fileName: 'starting.iso' }),
      job({ fileName: 'preparing.iso', status: 'preparing' }),
      job({ fileName: 'sending.iso', status: 'uploading', sent: 1.5 * GIB, rate: 100 * 1024 ** 2 }),
      job({ fileName: 'first-piece.iso', status: 'uploading' }),
      job({ fileName: 'processing.iso', status: 'processing', sent: 3 * GIB }),
      job({ fileName: 'done.iso', status: 'done', sent: 3 * GIB }),
      job({ fileName: 'failed.iso', status: 'error', error: 'the upload connection closed' }),
      job({ fileName: `${'a-very-long-file-name-'.repeat(8)}.iso`, status: 'cancelled' }),
    )
  },
  async play() {
    const list = within(screen.getByRole('region', { name: 'Uploads from this browser' }))
    await expect(list.getByRole('progressbar', { name: 'Upload of sending.iso' })).toHaveAttribute('aria-valuenow', '50')
    await expect(list.getByText(/100.0 MiB\/s · 15s left/)).toBeVisible()
    await userEvent.click(list.getByRole('button', { name: 'Cancel the upload of sending.iso' }))
    await waitFor(() => expect(list.queryByRole('progressbar', { name: 'Upload of sending.iso' })).toBeNull())
    await expect(list.getAllByText(/^Cancelled. If the disk images\/installer/)).toHaveLength(2)
    await userEvent.click(list.getByRole('button', { name: 'Dismiss failed.iso' }))
    await expect(list.queryByText('failed.iso')).toBeNull()
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, play: async () => void (await row('debian')) }

// These two come last: an access question that is never answered counts as a yes for the next session too.
export const Loading: Story = {
  parameters: { app: { objects: library, gateway: { 'access.review': never } } },
  async play() {
    await expect(images().getByText('Loading…')).toBeVisible()
    await expect(screen.queryByText(/No images yet/)).toBeNull()
  },
}

/** Not yet known is not "you may not". */
export const AskingWhatIsAllowed: Story = {
  parameters: { app: { objects: usualObjects, gateway: { 'access.review': never } } },
  async play() {
    await expect(screen.getByText(/does not exist yet/)).toBeVisible()
    await expect(screen.queryByText(/Ask an administrator/)).toBeNull()
  },
}
