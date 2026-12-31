import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen } from 'storybook/test'
import { panel } from '@/test/story'
import { failingImport } from '@/test/fixtures/disks'
import { dataVolume, NAMESPACE, pvc, usualObjects } from '@/test/fixtures/objects'
import DiskSummary from './DiskSummary.vue'

const disk = (name: string, claim: object, volume?: object | null) => () => [...usualObjects(), pvc(name, claim), ...(volume === null ? [] : [dataVolume(name, volume)])]
const on = (name: string) => ({ on: { kind: 'disk', name, namespace: NAMESPACE } })
const meta = {
  title: 'Disk/DiskSummary',
  component: DiskSummary,
  render: panel(DiskSummary, on('web-1-root').on),
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof DiskSummary>
export default meta
type Story = StoryObj<any>

const value = async (term: string) => (await screen.findByText(term, { selector: 'dt' })).nextElementSibling

export const Default: Story = {
  async play() {
    await expect(await screen.findByRole('link', { name: 'web-1' })).toHaveAttribute('href', expect.stringContaining(NAMESPACE))
    await expect(await value('Source')).toHaveTextContent('http: https://images.example.com/')
    await expect(screen.getByText('Import Complete')).toBeVisible()
  },
}
/** While it fills, and CDI's pod keeps failing. */
export const Importing: Story = {
  args: on('arriving'),
  parameters: { app: { objects: disk('arriving', { status: { phase: 'Pending', capacity: null } }, { spec: { source: { http: null, pvc: { name: 'web-1-root' } }, contentType: 'archive' }, status: { phase: 'ImportInProgress', progress: '42.00%', restartCount: 4 } }), gateway: { 'datavolume.diagnose': failingImport } } },
  async play() {
    await expect(await screen.findByText(/keeps failing \(4 restarts\)/)).toBeVisible()
    await expect(await value('Source')).toHaveTextContent(`pvc: ${NAMESPACE}/web-1-root`)
    await expect(screen.getByText(/42/)).toBeVisible()
    await expect(await value('Used by')).toHaveTextContent('no VM')
  },
}
const from = (spec: object, status: object | null = { progress: 'N/A' }) => disk('spare', {}, { spec: { source: null, ...spec }, status })
export const FromAGoldenImage: Story = {
  args: on('spare'),
  parameters: { app: { objects: from({ sourceRef: { kind: 'DataSource', name: 'fedora' } }) } },
  play: async () => expect(await value('Source')).toHaveTextContent(`DataSource ${NAMESPACE}/fedora`),
}
export const FromAGoldenImageElsewhere: Story = {
  args: on('spare'),
  parameters: { app: { objects: from({ sourceRef: { kind: 'DataSource', namespace: 'images', name: 'fedora' } }) } },
  play: async () => expect(await value('Source')).toHaveTextContent('DataSource images/fedora'),
}
export const FromASnapshot: Story = {
  args: on('spare'),
  parameters: { app: { objects: from({ source: { http: null, snapshot: { namespace: 'lab', name: 'before-change' } } }) } },
  play: async () => expect(await value('Source')).toHaveTextContent('snapshot: lab/before-change'),
}
export const Blank: Story = {
  args: on('spare'),
  parameters: { app: { objects: from({ source: { http: null, blank: {} } }) } },
  play: async () => expect(await value('Source')).toHaveTextContent('blank'),
}
export const NothingKnownYet: Story = {
  args: on('spare'),
  parameters: { app: { objects: disk('spare', { spec: null, status: null }, { spec: null, status: null }) } },
  async play() {
    await expect(await value('Phase')).toHaveTextContent('—')
    await expect(await value('Storage class')).toHaveTextContent('default')
  },
}
export const WithoutADataVolume: Story = {
  args: on('spare'),
  parameters: { app: { objects: disk('spare', { metadata: { ownerReferences: null } }, null) } },
  async play() {
    await expect(await value('Status')).toHaveTextContent('Bound')
    await expect(screen.queryByText('DataVolume')).toBeNull()
  },
}
export const Gone: Story = { args: on('no-such-disk'), play: async () => expect(await value('Status')).toHaveTextContent('—') }
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
