import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { sockets } from '../../../../.storybook/kit/mockSocket.js'
import { realUser } from '../../../../.storybook/kit/user.js'
import { closed, dialog } from '@/test/story'
import { calls, fail, never } from '@/test/gateway'
import { GIB, probed, uploadBegun } from '@/test/fixtures/disks'
import { NAMESPACE, namespace } from '@/test/fixtures/objects'
import { imageNamespace } from './helpers'
import { cancelUpload, uploads } from './uploads'
import CreateDiskDialog from './CreateDiskDialog.vue'

const meta = {
  title: 'Create/CreateDiskDialog',
  component: CreateDiskDialog,
  render: dialog(CreateDiskDialog),
  parameters: { app: { gateway: { 'datavolume.probe': probed('iso', 3 * GIB, 3 * GIB), 'upload.begin': uploadBegun } } },
  beforeEach: () => () => {
    uploads.jobs.forEach(cancelUpload)
    uploads.jobs.splice(0)
  },
} satisfies Meta<typeof CreateDiskDialog>
export default meta
type Story = StoryObj<typeof meta>

const box = () => within(screen.getAllByRole('dialog')[0])
const field = (label: string) => box().getByLabelText<HTMLInputElement>(new RegExp(`^${label.replace(/[()]/g, '\\$&')}\\*?$`))
const fill = async (label: string, value: string) => {
  await userEvent.clear(field(label))
  if (value) await userEvent.type(field(label), value)
}
const choose = (label: string, value: string) => userEvent.selectOptions(field(label), value)
const press = (name: string) => userEvent.click(box().getByRole('button', { name }))
/** A file of any size, without its bytes. */
const file = (name: string, size = 1000) => Object.defineProperty(new File(['x'], name), 'size', { value: size })
const pickFile = (...files: File[]) => {
  const input = field('File')
  Object.defineProperty(input, 'files', { configurable: true, value: files })
  return fireEvent.change(input)
}

/** Pressing Create too early says what is missing, and goes there. */
export const EmptyDisk: Story = {
  async play() {
    await press('Create')
    await waitFor(() => expect(field('Name')).toHaveFocus())
    await expect(field('Name')).toHaveAccessibleDescription('A name is required')
    await fill('Name', 'Data disk')
    await expect(field('Name')).toHaveAccessibleDescription(/lowercase letters/)
    await choose('Namespace', NAMESPACE)
    await fill('Name', 'web-1-root')
    await expect(field('Name')).toHaveAccessibleDescription(`A disk named web-1-root already exists in ${NAMESPACE}`)
    await fill('Name', 'data')
    await fill('Size (GiB)', '')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription('The size must be more than 0')
    await press('Create')
    await expect(calls('datavolume.create')).toEqual([])
    await fill('Size (GiB)', '20')
    await choose('Image library', 'disk')
    await press('Create')
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(calls('datavolume.create')[0].body).toMatchObject({
      metadata: { name: 'data', namespace: NAMESPACE, labels: { 'kubevirt-webgui/image-type': 'disk' } },
      spec: { source: { blank: {} }, storage: { storageClassName: 'fast', resources: { requests: { storage: '20Gi' } } } },
    })
    await expect(await screen.findByRole('dialog', { name: /^Task viewer/ })).toBeVisible()
  },
}

/** Name, content and size come from the address, until the person changes them. */
export const DownloadAnImage: Story = {
  args: { source: 'http', imageType: null, namespace: 'lab' },
  async play() {
    await waitFor(() => expect(field('URL')).toHaveFocus())
    await press('Download')
    await expect(field('URL')).toHaveAccessibleDescription('Enter the address of the image')
    await expect(box().getByRole('group', { name: 'Content' })).toHaveAccessibleDescription('Choose whether this is an ISO or a disk image')
    await fill('URL', 'images.example.com/installer.iso')
    await expect(field('URL')).toHaveAccessibleDescription(/must start with http/)
    await fill('URL', 'https://images.example.com/installer.iso')
    await expect(field('Name')).toHaveValue('installer')
    await expect(box().getByRole('radio', { name: /^ISO image/ })).toBeChecked()
    await waitFor(() => expect(field('Size (GiB)')).toHaveAccessibleDescription('iso, 3.0 GiB: needs 3 GiB.'), { timeout: 3000 })
    await expect(field('Size (GiB)')).toHaveValue(3)

    // What the person chose stays.
    await userEvent.click(box().getByRole('radio', { name: /^Disk image/ }))
    await fill('Name', 'my-installer')
    await fill('Size (GiB)', '8')
    await fill('URL', 'https://images.example.com/other.iso')
    await waitFor(() => expect(field('Size (GiB)')).toHaveAccessibleDescription(/needs 3 GiB/), { timeout: 3000 })
    await expect([field('Name').value, field('Size (GiB)').value]).toEqual(['my-installer', '8'])
    await expect(box().getByRole('radio', { name: /^Disk image/ })).toBeChecked()
    await userEvent.click(box().getByRole('radio', { name: /^ISO image/ }))
    await press('Download')
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(calls('datavolume.create')[0].body).toMatchObject({ metadata: { labels: { 'kubevirt-webgui/image-type': 'iso' } }, spec: { source: { http: { url: 'https://images.example.com/other.iso' } } } })
    await expect(imageNamespace.value).toBe('lab')
  },
}

const said: Record<string, object> = {
  'a.qcow2': { format: 'qcow2', fileSize: 400 * 1024 ** 2, virtualSize: 10 * GIB },
  'b.qcow2': { format: 'qcow2', fileSize: null, virtualSize: 10 * GIB },
  'c.iso.xz': { format: 'xz', fileSize: 700 * 1024 ** 2, virtualSize: null },
}
/** What the server read of each kind of file. A compressed ISO stays an ISO. */
export const WhatTheImageNeeds: Story = {
  args: { source: 'http', imageType: null },
  parameters: { app: { gateway: { 'datavolume.probe': ({ params }: any) => said[params.url.split('/').pop()] ?? Promise.reject({ status: 502, code: 'ProbeFailed', message: 'the server answered 404' }) } } },
  async play() {
    const says = (hint: RegExp) => waitFor(() => expect(field('Size (GiB)')).toHaveAccessibleDescription(hint), { timeout: 3000 })
    await fill('URL', 'https://images.example.com/a.qcow2')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/images expand/)
    await says(/^Reading/)
    await says(/^qcow2, 400.0 MiB expanding to 10.0 GiB: needs 10 GiB/)
    await fill('URL', 'https://images.example.com/b.qcow2')
    await says(/^qcow2, unknown size expanding/)
    await fill('URL', 'https://images.example.com/c.iso.xz')
    await says(/^xz, 700.0 MiB: the size inside is only known once downloaded/)
    await expect(box().getByRole('radio', { name: /^ISO image/ })).toBeChecked()
    await fill('URL', 'https://images.example.com/gone.img')
    await says(/^Could not read the image’s size \(the server answered 404\)/)
    await fill('URL', 'https://images.example.com/appliance.ova')
    await expect(field('URL')).toHaveAccessibleDescription(/Extract the VMDK/)
  },
}

/** A copy is never smaller than what it copies. */
export const CloneADisk: Story = {
  args: { namespace: 'lab' },
  async play() {
    await choose('Source', 'pvc')
    await press('Create')
    await expect(field('Disk to clone')).toHaveAccessibleDescription('Choose a disk to clone')
    await waitFor(() => expect(within(field('Disk to clone')).getAllByRole('option').length).toBeGreaterThan(1))
    await fill('Size (GiB)', '100')
    await choose('Disk to clone', `${NAMESPACE}/web-1-root`)
    await expect(field('Size (GiB)')).toHaveValue(100)
    await choose('Disk to clone', '')
    await fill('Size (GiB)', '10')
    await choose('Disk to clone', `${NAMESPACE}/web-1-root`)
    await expect(field('Size (GiB)')).toHaveValue(40)
    await fill('Size (GiB)', '10')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription('The disk must be at least as large as the one it copies (40 GiB)')
    await fill('Size (GiB)', '50')
    await fill('Name', 'copy')
    await press('Create')
    await waitFor(() => expect(calls('datavolume.create')).toHaveLength(1))
    await expect(calls('datavolume.create')[0].body.spec.source).toEqual({ pvc: { namespace: NAMESPACE, name: 'web-1-root' } })
  },
}

export const FromARegistry: Story = {
  async play() {
    await choose('Source', 'registry')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/written out raw/)
    await press('Create')
    await expect(field('Image')).toHaveAccessibleDescription('Enter a container image')
    await fill('Image', 'quay.io/containerdisks/debian:12')
    await choose('Namespace', 'New namespace…')
    await expect(field('Namespace')).toHaveAccessibleDescription('Choose a namespace')
    await fill('Namespace', 'Green House')
    await press('Create')
    await expect(calls('datavolume.create')).toEqual([])
    await fill('Namespace', 'greenhouse')
    await fill('Name', 'debian')
    await press('Create')
    await waitFor(() => expect(calls('datavolume.create')).toHaveLength(1))
    await expect(calls('resource.create')[0]).toMatchObject({ resource: 'namespaces', body: { metadata: { name: 'greenhouse' } } })
    await expect(calls('datavolume.create')[0].body.spec.source).toEqual({ registry: { url: 'docker://quay.io/containerdisks/debian:12' } })
  },
}

/** What a file has to be. */
export const Upload: Story = {
  args: { source: 'upload', imageType: null },
  async play() {
    await press('Upload')
    await expect(field('File')).toHaveAccessibleDescription('Choose a file')
    await pickFile(file('empty.iso', 0))
    await expect(field('File')).toHaveAccessibleDescription('This file is empty')
    await pickFile(file('appliance.ova'))
    await expect(field('File')).toHaveAccessibleDescription(/Extract the VMDK/)
    await pickFile(file('Installer 24.iso', 3 * GIB))
    await expect(field('File')).toHaveAccessibleDescription(/^3.0 GiB · ISO image/)
    await expect(field('Name')).toHaveValue('installer-24')
    // The file picker was cancelled.
    await pickFile()
    await expect(field('File')).toHaveAccessibleDescription('Choose a file')
    await expect(field('Name')).toHaveValue('installer-24')
    await fill('Name', 'mine')
    await fill('Size (GiB)', '9')
    await pickFile(file('memory-stick.bin', GIB))
    await expect(field('File')).toHaveAccessibleDescription(/^1.0 GiB. It keeps uploading/)
    await expect([field('Name').value, field('Size (GiB)').value]).toEqual(['mine', '9'])
  },
}

/** The upload goes on after the dialog has closed. */
export const UploadStarts: Story = {
  args: { source: 'upload', imageType: null },
  async play() {
    await pickFile(file('Installer 24.iso', 3 * GIB))
    await expect(field('Name')).toHaveValue('installer-24')
    await expect(field('Size (GiB)')).toHaveValue(4)
    await expect(box().getByRole('radio', { name: /^ISO image/ })).toBeChecked()
    // Another file: another name and another kind.
    await pickFile(file('debian.qcow2', GIB))
    await expect(field('Name')).toHaveValue('debian')
    await expect(box().getByRole('radio', { name: /^Disk image/ })).toBeChecked()
    await fill('Size (GiB)', '0.5')
    await expect(field('Size (GiB)')).toHaveAccessibleDescription(/at least as large as the file \(1.0 GiB\)/)
    await fill('Size (GiB)', '12')
    await userEvent.dblClick(box().getByRole('button', { name: 'Upload' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith({ upload: true }))
    await expect(calls('upload.begin')).toEqual([expect.objectContaining({ name: 'debian', imageType: 'disk', diskSize: '12Gi', storageClass: 'fast', fileName: 'debian.qcow2' })])
    await expect(new URL(sockets.at(-1)!.url).pathname).toMatch(/^\/ws\/upload\//)
  },
}

/** Every upload is kept in the image library, so the form does not offer otherwise. */
export const UploadFromTheDiskDialog: Story = {
  async play() {
    await choose('Source', 'upload')
    await expect(field('Image library')).toHaveValue('disk')
    await expect(within(field('Image library')).queryByRole('option', { name: /Don't add/ })).toBeNull()
    await choose('Source', 'blank')
    await expect(field('Image library')).toHaveValue('')
    await choose('Image library', 'iso')
    await choose('Source', 'upload')
    await expect(field('Image library')).toHaveValue('iso')
    await choose('Source', 'blank')
    await choose('Image library', '')
    await choose('Source', 'upload')
    await pickFile(file('a.img', GIB))
    await press('Upload')
    await expect(field('Image library')).toHaveAccessibleDescription(/ISO or a disk image/)
    await choose('Image library', 'disk')
    await press('Upload')
    await waitFor(() => expect(calls('upload.begin')).toEqual([expect.objectContaining({ imageType: 'disk' })]))
  },
}

export const UploadRefused: Story = {
  args: { source: 'upload', imageType: 'iso' },
  parameters: { app: { gateway: { 'upload.begin': fail(403, 'Forbidden', 'you may not create DataVolumes in kubevirt-images') } } },
  async play() {
    const before = imageNamespace.value
    await pickFile(file('installer.iso'))
    await choose('Namespace', 'lab')
    await press('Upload')
    await waitFor(() => expect(calls('upload.begin')).toHaveLength(1))
    await expect(imageNamespace.value).toBe(before)
    await expect(await box().findByText('you may not create DataVolumes in kubevirt-images')).toBeVisible()
    await expect(closed).not.toHaveBeenCalled()
  },
}

export const NoPermission: Story = {
  parameters: { app: { gateway: { 'datavolume.create': fail(403, 'Forbidden', 'datavolumes.cdi.kubevirt.io is forbidden: User "ada" cannot create resource "datavolumes"') } } },
  async play() {
    await fill('Name', 'data')
    await press('Create')
    await expect(await box().findByText(/cannot create resource "datavolumes"/)).toBeVisible()
    await expect(box().getByRole('button', { name: 'Create' })).toBeEnabled()
  },
}

/** One click, one disk: nothing closes the dialog while it is being made. */
export const Creating: Story = {
  parameters: { app: { gateway: { 'datavolume.create': never } } },
  async play() {
    const user = await realUser()
    await fill('Name', 'data')
    const button = box().getByRole('button', { name: 'Create' })
    button.click()
    button.click()
    await waitFor(() => expect(button).toBeDisabled())
    await user.keyboard('{Escape}')
    await expect(closed).not.toHaveBeenCalled()
    await expect(calls('datavolume.create')).toHaveLength(1)
  },
}

/** Someone without the usual namespace starts in one they do have. */
export const AnotherNamespace: Story = {
  parameters: { app: { objects: () => [namespace('greenhouse')] } },
  play: async () => expect(field('Namespace')).toHaveValue('greenhouse'),
}
export const NoNamespaces: Story = {
  parameters: { app: { objects: () => [] } },
  play: async () => expect(field('Namespace')).toHaveValue('default'),
}

export const Leaving: Story = {
  async play() {
    const user = await realUser()
    await fill('Name', 'data')
    await user.keyboard('{Escape}')
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const LongText: Story = {
  args: { source: 'http', imageType: null },
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: { gateway: { 'datavolume.create': fail(422, 'Invalid', `admission webhook "datavolume-validate.example.com" denied the request: ${'a-very-long-reason-'.repeat(12)}`) } } },
  async play() {
    await fill('URL', `https://images.example.com/${'deep/'.repeat(20)}installer.iso`)
    await press('Download')
    await expect(await box().findByText(/denied the request/)).toBeVisible()
  },
}
