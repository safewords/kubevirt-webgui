import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import ExposeDialog from './ExposeDialog.vue'

const meta = {
  title: 'Network/ExposeDialog',
  component: ExposeDialog as never,
  render: dialog(ExposeDialog),
  args: { namespace: NAMESPACE, vm: 'web-1' },
} satisfies Meta
export default meta
type Story = StoryObj

const SERVICES = { apiVersion: 'v1', resource: 'services', namespace: NAMESPACE }
const open = async () => within(await screen.findByRole('dialog', { name: /^Expose / }))
const port = (form: any, n: number) => within(form.getByRole('group', { name: `Port ${n}` }))
const create = (form: any) => form.getByRole('button', { name: 'Create service' })
const set = async (field: HTMLElement, text: string) => {
  await userEvent.clear(field)
  if (text) await userEvent.type(field, text)
}
const made = async () => {
  await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
  return theCluster().list(SERVICES)[0]
}

/** SSH from inside the cluster: what it is when it opens. */
export const Default: Story = {
  async play() {
    const form = await open()
    await expect(form.getByLabelText('Service name')).toHaveValue('web-1-ssh')
    await userEvent.click(create(form))
    await expect(await made()).toMatchObject({
      metadata: { name: 'web-1-ssh', labels: { 'kubevirt-webgui/exposes': 'web-1' } },
      spec: { type: 'ClusterIP', selector: { 'vm.kubevirt.io/name': 'web-1' }, ports: [{ name: 'ssh', port: 22, targetPort: 22, protocol: 'TCP' }] },
    })
  },
}

export const OnItsOwnAddress: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Type'), 'LoadBalancer')
    await userEvent.type(form.getByLabelText('Requested address (optional, MetalLB)'), '198.51.100.7')
    await userEvent.click(form.getByRole('button', { name: 'SSH' }))
    await expect(form.queryByRole('group', { name: 'Port 2' })).toBeNull()
    await userEvent.click(form.getByRole('button', { name: 'HTTP' }))
    await set(port(form, 2).getByLabelText('Guest port'), '8080')
    await set(port(form, 2).getByLabelText('Node port'), '30080')
    await userEvent.selectOptions(port(form, 1).getByLabelText('Protocol'), 'UDP')
    await userEvent.click(create(form))
    const { metadata, spec } = await made()
    await expect(metadata.annotations).toEqual({ 'metallb.universe.tf/loadBalancerIPs': '198.51.100.7' })
    await expect(spec!.ports).toEqual([{ name: 'ssh', port: 22, targetPort: 22, protocol: 'UDP' }, { name: 'http', port: 80, targetPort: 8080, protocol: 'TCP', nodePort: 30080 }])
  },
}

export const Problems: Story = {
  async play() {
    const form = await open()
    await set(form.getByLabelText('Service name'), 'Web 1')
    await expect(form.getByText(/the name takes lowercase letters/)).toBeVisible()
    await set(form.getByLabelText('Service name'), 'web')
    await set(port(form, 1).getByLabelText('Name'), 'S S H')
    await expect(form.getByText(/the port name “S S H” takes/)).toBeVisible()
    await set(port(form, 1).getByLabelText('Name'), 'http')
    await userEvent.click(form.getByRole('button', { name: 'HTTP' }))
    await expect(form.getByText('port names must be unique')).toBeVisible()
    await userEvent.click(form.getByRole('button', { name: 'Remove port 2' }))
    await set(port(form, 1).getByLabelText('Port'), '70000')
    await expect(form.getByText('ports must be whole numbers from 1 to 65535')).toBeVisible()
    await userEvent.click(form.getByRole('button', { name: 'Remove port 1' }))
    await expect(form.getByText('add at least one port')).toBeVisible()
    await expect(create(form)).toBeDisabled()
  },
}

export const HalfAPort: Story = {
  async play() {
    const form = await open()
    for (const label of ['Port', 'Guest port']) {
      const field = port(form, 1).getByLabelText(label)
      for (const wrong of ['22.5', '']) {
        await set(field, wrong)
        await expect(form.getByText('ports must be whole numbers from 1 to 65535')).toBeVisible()
        await expect(create(form)).toBeDisabled()
      }
      await set(field, '22')
      await waitFor(() => expect(create(form)).toBeEnabled())
    }
  },
}

/** A node port typed before turning back to ClusterIP is not used, so it is in nobody's way. */
export const NodePortLeftBehind: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Type'), 'NodePort')
    await set(port(form, 1).getByLabelText('Node port'), '70000')
    await waitFor(() => expect(create(form)).toBeDisabled())
    await userEvent.selectOptions(form.getByLabelText('Type'), 'ClusterIP')
    await waitFor(() => expect(create(form)).toBeEnabled())
    await userEvent.click(create(form))
    await expect((await made()).spec!.ports).toEqual([{ name: 'ssh', port: 22, targetPort: 22, protocol: 'TCP' }])
  },
}

/** The range is a setting of the cluster, so the server decides. */
export const NodePortOutsideTheUsual: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Type'), 'NodePort')
    await set(port(form, 1).getByLabelText('Node port'), '70000')
    await expect(form.getByText('node ports must be whole numbers from 1 to 65535')).toBeVisible()
    await set(port(form, 1).getByLabelText('Node port'), '2222')
    await expect(form.getByText(/usually hand out node ports from 30000 to 32767/)).toBeVisible()
    await userEvent.click(create(form))
    await expect((await made()).spec!.ports[0].nodePort).toBe(2222)
  },
}

/** Ports without a name get one of their own, and the same port twice is said before the server refuses it. */
export const SeveralPorts: Story = {
  async play() {
    const form = await open()
    await set(port(form, 1).getByLabelText('Name'), 'port-0')
    for (const [n, number] of [[2, '8001'], [3, '8001']] as const) {
      await userEvent.click(form.getByRole('button', { name: 'Add port' }))
      await set(port(form, n).getByLabelText('Port'), number)
    }
    await expect(form.getByText('port 8001/TCP is there twice')).toBeVisible()
    await expect(create(form)).toBeDisabled()
    await userEvent.selectOptions(port(form, 3).getByLabelText('Protocol'), 'UDP')
    await userEvent.click(create(form))
    await expect((await made()).spec!.ports.map((p: any) => [p.name, p.port, p.protocol])).toEqual([['port-0', 22, 'TCP'], ['port-1', 8001, 'TCP'], ['port-2', 8001, 'UDP']])
  },
}

export const RequestedAddress: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Type'), 'LoadBalancer')
    const address = form.getByLabelText('Requested address (optional, MetalLB)')
    await set(address, '198.51.100.7, lb')
    await expect(form.getByText('“lb” is not an IP address')).toBeVisible()
    await expect(create(form)).toBeDisabled()
    await set(address, '198.51.100.7, 2001:db8::7')
    await waitFor(() => expect(create(form)).toBeEnabled())
  },
}

/** The name follows the first port until someone types one, and a preset leaves that one alone. */
export const Name: Story = {
  args: { vm: 'a-machine-whose-name-uses-all-of-the-sixty-three-letters-allowe' },
  async play() {
    const form = await open()
    const name = form.getByLabelText('Service name') as HTMLInputElement
    await expect(name.value).toMatch(/^a-machine-.*[a-z]-ssh$/)
    await expect(name.value.length).toBeLessThan(64)
    await userEvent.click(form.getByRole('button', { name: 'Remove port 1' }))
    await expect(name.value).toMatch(/-service$/)
    await userEvent.click(form.getByRole('button', { name: 'RDP' }))
    await waitFor(() => expect(name.value).toMatch(/-rdp$/))
    await set(name, 'mine')
    await userEvent.click(form.getByRole('button', { name: 'Remove port 1' }))
    await userEvent.click(form.getByRole('button', { name: 'HTTPS' }))
    await expect(name).toHaveValue('mine')
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(409, 'AlreadyExists', 'services "web-1-ssh" already exists') } } },
  async play() {
    const form = await open()
    await userEvent.click(create(form))
    await expect(await form.findByText(/already exists/)).toBeVisible()
    await userEvent.click(form.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
    await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
    await userEvent.click((await open()).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
    await expect(calls('resource.create')).toHaveLength(1)
  },
}

export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Type'), 'NodePort')
    await userEvent.click(form.getByRole('button', { name: 'RDP' }))
  },
}
