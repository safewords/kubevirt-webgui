import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { address, broken, screenOf, without } from '@/test/fixtures/datacenter'
import { event, NAMESPACE } from '@/test/fixtures/objects'
import { never, theCluster } from '@/test/gateway'
import EventsPanel from './EventsPanel.vue'

const on = (kind: string, name: string, namespace?: string) => ({ kind, name, namespace })
const objects = () => [
  ...without('Event'),
  event('a', on('VirtualMachineInstance', 'web-1', NAMESPACE)),
  event('b', on('VirtualMachine', 'gpu-trial', 'lab'), { type: 'Warning', reason: 'FailedCreate', message: `Error creating pod: exceeded quota: lab. ${'The namespace has no memory left for this machine. '.repeat(5)}`, count: 4 }),
  event('c', on('Pod', 'virt-launcher-web-1-abcde', NAMESPACE), { reason: 'Pulled', message: 'Container image already present' }),
  event('d', on('Pod', 'reports-7d9', 'default'), { reason: 'BackOff', type: 'Warning', message: 'Back-off restarting failed container' }),
  event('e', on('PersistentVolumeClaim', 'web-1-root', NAMESPACE), { reason: 'Provisioned', message: 'Bound', source: null, reportingComponent: 'rbd.csi.ceph.com' }),
  event('f', on('Node', 'heron'), { reason: 'NodeReady', message: 'Node heron is ready' }),
  event('h', on('Namespace', 'lab'), { reason: 'Created', message: 'Namespace made', count: null, series: { count: 7 }, source: null }),
  { ...event('i', on('Pod', 'gone'), { reason: 'Odd', message: 'About nothing at all', count: null }), involvedObject: undefined },
  event('g', on('KubeVirt', 'kubevirt', 'kubevirt'), { reason: 'Updated', message: 'Settings read', firstTimestamp: null, lastTimestamp: null, eventTime: null, metadata: { creationTimestamp: null } }),
]

const meta = {
  title: 'Datacenter/EventsPanel',
  component: EventsPanel,
  render: screenOf(EventsPanel),
  parameters: { layout: 'fullscreen', app: { objects } },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    const link = await canvas.findByRole('link', { name: /gpu-trial/ })
    await expect(canvas.queryByText(/reports-7d9/)).toBeNull()
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Virtualization only' }))
    await expect(await canvas.findByText(/reports-7d9/)).toBeVisible()
    await expect(canvas.getByText('About nothing at all')).toBeVisible()
    await expect(within(canvas.getByRole('link', { name: /lab$/ }).closest('tr')!).getByText('7')).toBeVisible()
    await expect(canvas.getByText('2 warnings')).toBeVisible()
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Warnings only' }))
    await expect(await canvas.findByText('2 shown')).toBeVisible()
    await userEvent.click(link)
    await waitFor(() => expect(address()).toBe('/n/vm/lab/gpu-trial'))
  },
}

/** Events last an hour. The choice stays when the last one of its kind goes. */
export const FilterThatEmpties: Story = {
  async play({ canvas }) {
    await canvas.findByRole('link', { name: /gpu-trial/ })
    const kind = canvas.getByRole('combobox', { name: 'Object kind' })
    await userEvent.selectOptions(kind, 'VirtualMachine')
    await expect(await canvas.findByText('1 warning')).toBeVisible()
    theCluster().delete({ apiVersion: 'v1', resource: 'events', namespace: 'lab', name: 'b' })
    await expect(await canvas.findByText('No events match these filters')).toBeVisible()
    await expect(kind).toHaveValue('VirtualMachine')
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => without('Event') } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^No events\./)).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch events': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch events': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the events')).toBeVisible()
    await expect(canvas.queryByRole('table')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
