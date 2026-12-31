import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { DAY, HOUR, NAMESPACE, ago, condition, node, usualObjects } from '@/test/fixtures/objects'
import { networkObjects, service } from '@/test/fixtures/networks'
import { calls, never } from '@/test/gateway'
import { panel } from '@/test/story'
import VmServices from './VmServices.vue'

const meta = {
  title: 'Network/VmServices',
  component: VmServices as never,
  render: panel(VmServices, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: networkObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const SERVICES = { apiVersion: 'v1', resource: 'services', namespace: NAMESPACE }
const connect = async (canvas: any) => (await canvas.findAllByRole('button', { name: /^Copy / })).map((b: HTMLElement) => b.getAttribute('aria-label')!.slice(5))
const row = (canvas: any, name: RegExp) => canvas.findByRole('row', { name }) as Promise<HTMLElement>

export const Default: Story = {
  async play({ canvas }) {
    await expect(await row(canvas, /^web-1-http LoadBalancer 10.43.0.21 80→8080\/TCP \(node 30080\), 443\/TCP \(node 30443\) 198.51.100.7 9d/)).toBeVisible()
    await expect(await row(canvas, /^web-1-ssh ClusterIP 10.43.0.20 22\/TCP — 2d/)).toBeVisible()
    await waitFor(async () => expect(await connect(canvas)).toEqual(['198.51.100.7:80', '192.0.2.11:30080', 'web-1-http.virtual-machines.svc:80', '198.51.100.7:443', '192.0.2.11:30443', 'web-1-http.virtual-machines.svc:443', 'web-1-ssh.virtual-machines.svc:22']))
    const expose = canvas.getByRole('button', { name: 'Expose' })
    await waitFor(() => expect(expose).toBeEnabled())
    await userEvent.click(expose)
    await expect(await screen.findByRole('dialog', { name: 'Expose web-1' })).toBeVisible()
  },
}

export const Copy: Story = {
  async play({ canvas }) {
    const write = fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('blocked'))
    const old = document.execCommand
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } })
    document.execCommand = () => false
    try {
      const copy = await canvas.findByRole('button', { name: 'Copy web-1-ssh.virtual-machines.svc:22' })
      await userEvent.click(copy)
      await expect(await screen.findByText('Copied')).toBeInTheDocument()
      await expect(write).toHaveBeenCalledWith('web-1-ssh.virtual-machines.svc:22')
      await userEvent.click(copy)
      await expect(await screen.findByText('The browser blocked clipboard access')).toBeInTheDocument()
    } finally {
      delete (navigator as any).clipboard
      document.execCommand = old
    }
  },
}

export const Delete: Story = {
  async play({ canvas }) {
    const remove = await canvas.findByRole('button', { name: 'Delete web-1-ssh' })
    await waitFor(() => expect(remove).toBeEnabled())
    const question = async () => within(await screen.findByRole('dialog', { name: 'Delete service' }))
    await userEvent.click(remove)
    await expect((await question()).getByText(/Delete the service web-1-ssh\? The VM web-1 stops being reachable through it/)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Cancel' }))
    await expect(calls('resource.delete')).toEqual([])
    await userEvent.click(remove)
    await userEvent.click((await question()).getByRole('button', { name: 'Delete service' }))
    await waitFor(() => expect(canvas.queryByText('web-1-ssh')).toBeNull())
    await expect(calls('resource.delete')).toEqual([{ ...SERVICES, name: 'web-1-ssh' }])
  },
}

/** No address yet, IPv6, one port over two protocols, and a node that is down. */
export const WaysIn: Story = {
  parameters: {
    app: {
      objects: () => [
        node('avocet', { status: { addresses: [{ type: 'InternalIP', address: '192.0.2.99' }], conditions: [condition('Ready', 'Unknown', 'NodeStatusUnknown')] } }),
        ...usualObjects().filter((o) => o.kind !== 'Node'),
        node('heron', { status: { addresses: [{ type: 'InternalIP', address: '2001:db8::b' }] } }),
        service('dns', 'web-1', [{ port: 53, protocol: 'UDP', nodePort: 30053 }, { port: 53, protocol: 'TCP', nodePort: 30053 }], { spec: { type: 'LoadBalancer' } }),
      ],
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('pending…')).toBeVisible()
    await waitFor(async () => expect(await connect(canvas)).toEqual(['[2001:db8::b]:30053', 'dns.virtual-machines.svc:53']))
  },
}

/** Five hours come before two days, though five is more than two. */
export const SortedByAge: Story = {
  parameters: { app: { objects: () => [...usualObjects(), ...([['weeks', 20 * DAY], ['hours', 5 * HOUR], ['days', 2 * DAY]] as const).map(([name, old]) => service(name, 'web-1', undefined, { metadata: { creationTimestamp: ago(old) } }))] } },
  async play({ canvas }) {
    await canvas.findByText('weeks')
    await userEvent.click(canvas.getByRole('button', { name: 'Age' }))
    await waitFor(() => expect(canvas.getAllByRole<HTMLTableRowElement>('row').slice(1).map((r) => r.cells[0].textContent)).toEqual(['hours', 'days', 'weeks']))
  },
}

export const Empty: Story = {
  args: { on: { kind: 'vm', name: 'database', namespace: NAMESPACE } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/^Not exposed/)).toBeVisible()
    await expect(canvas.queryByText('Connect')).toBeNull()
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch services': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create services', 'delete services'] } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('button', { name: 'Delete web-1-ssh' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Expose' })).toBeDisabled()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list services'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the services')).toBeVisible()
    const before = calls('watch').length
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before))
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
