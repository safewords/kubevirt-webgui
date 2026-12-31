import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen } from 'storybook/test'
import { panel } from '@/test/story'
import { never } from '@/test/gateway'
import { event, NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import DiskEvents from './DiskEvents.vue'

const events = () => [
  ...usualObjects(),
  event('bound', { kind: 'PersistentVolumeClaim', name: 'web-1-root' }, { reason: 'ProvisioningSucceeded', message: 'Successfully provisioned volume' }),
  event('importer', { kind: 'Pod', name: 'importer-web-1-root' }, { type: 'Warning', reason: 'BackOff', message: 'Back-off restarting failed container' }),
  event('someone-elses', { kind: 'PersistentVolumeClaim', name: 'database-root' }, { message: 'Not about this disk' }),
]
const meta = {
  title: 'Disk/DiskEvents',
  component: DiskEvents,
  render: panel(DiskEvents, { kind: 'disk', name: 'web-1-root', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: events } },
} satisfies Meta<typeof DiskEvents>
export default meta
type Story = StoryObj<any>

/** The claim's events, the DataVolume's, and those of the pods CDI runs for it. */
export const Default: Story = {
  async play() {
    await expect(await screen.findByText('Successfully provisioned volume')).toBeVisible()
    await expect(screen.getByText('Back-off restarting failed container')).toBeVisible()
    await expect(screen.queryByText('Not about this disk')).toBeNull()
  },
}
export const Empty: Story = { parameters: { app: { objects: usualObjects } } }
export const Loading: Story = { parameters: { app: { gateway: { 'watch events': never } } } }
export const NoPermission: Story = { parameters: { app: { objects: events, denied: ['list events'] } } }
export const DiskIsGone: Story = { args: { on: { kind: 'disk', name: 'no-such-disk', namespace: NAMESPACE } } }
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
