import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects, vm } from '@/test/fixtures/objects'
import { ALL_VMS, oneVm } from '@/test/fixtures/namespaces'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import FirewallRuleDialog from './FirewallRuleDialog.vue'

const meta = {
  title: 'Namespace/FirewallRuleDialog',
  component: FirewallRuleDialog as never,
  render: dialog(FirewallRuleDialog),
  args: { namespace: NAMESPACE },
} satisfies Meta
export default meta
type Story = StoryObj

const POLICIES = { apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: NAMESPACE }
const open = async () => within(await screen.findByRole('dialog', { name: `Add firewall rule in ${NAMESPACE}` }))
const add = (form: any) => form.getByRole('button', { name: 'Add rule' })
const set = async (form: any, label: string, text: string) => {
  const field = form.getByLabelText(label)
  await userEvent.clear(field)
  if (text) await userEvent.type(field, text)
}
const made = async () => {
  await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
  return theCluster().list(POLICIES)[0]
}

/** SSH to every VM, from anywhere: what it is when it opens. */
export const Default: Story = {
  async play() {
    const form = await open()
    await userEvent.click(add(form))
    const policy = await made()
    await expect(policy.spec).toEqual({ podSelector: ALL_VMS, policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP', port: 22 }] }] })
    await expect(policy.metadata.name).toMatch(/^fw-vms-in-[a-z0-9]{4}$/)
    await expect(policy.metadata.annotations).toBeUndefined()
  },
}

/** Every kind of source, and ports as a number, a range, a name and all of them. */
export const EveryKindOfSource: Story = {
  args: { vm: 'web-1' },
  async play() {
    const form = await open()
    await waitFor(() => expect(form.getByLabelText('Applies to')).toHaveValue('web-1'))
    await expect(form.getByRole('button', { name: 'Remove source 1' })).toBeDisabled()
    await userEvent.selectOptions(form.getByLabelText('Source 1: kind'), 'IP / CIDR')
    await set(form, 'Source 1: IP range', '10.0.0.0/8')
    await set(form, 'Source 1: except these ranges', '10.1.0.0/16, 10.2.0.0/16')
    for (const [i, kind] of ['Namespace', 'Pods with labels', `VM in ${NAMESPACE}`, 'IP / CIDR'].entries()) {
      await userEvent.click(form.getByRole('button', { name: 'Add source' }))
      await userEvent.selectOptions(form.getByLabelText(`Source ${i + 2}: kind`), kind)
    }
    await expect(form.getByText(/choose a namespace; (.*; )?choose a VM/)).toBeVisible()
    await expect(add(form)).toBeDisabled()
    await set(form, 'Source 2: namespace', 'lab')
    await set(form, 'Source 3: pod labels', 'app=web, tier=frontend')
    await userEvent.selectOptions(form.getByLabelText('Source 4: VM'), 'database')
    await userEvent.click(form.getByRole('button', { name: 'Remove source 5' }))
    await userEvent.click(form.getByRole('button', { name: 'HTTPS' }))
    for (const [i, port] of ['8000-8080', 'metrics', ''].entries()) {
      await userEvent.click(form.getByRole('button', { name: 'Add port' }))
      await set(form, `Port ${i + 3}: number, range or name`, port)
    }
    await userEvent.selectOptions(form.getByLabelText('Port 5: protocol'), 'SCTP')
    await userEvent.click(form.getByRole('button', { name: 'Remove port 1' }))
    await set(form, 'Comment', 'the office')
    await userEvent.click(add(form))
    const policy = await made()
    await expect(policy.metadata.annotations).toEqual({ 'kubevirt-webgui/comment': 'the office' })
    await expect(policy.spec).toEqual({
      podSelector: oneVm('web-1'),
      policyTypes: ['Ingress'],
      ingress: [
        {
          from: [{ ipBlock: { cidr: '10.0.0.0/8', except: ['10.1.0.0/16', '10.2.0.0/16'] } }, { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'lab' } } }, { podSelector: { matchLabels: { app: 'web', tier: 'frontend' } } }, { podSelector: oneVm('database') }],
          ports: [{ protocol: 'TCP', port: 443 }, { protocol: 'TCP', port: 8000, endPort: 8080 }, { protocol: 'TCP', port: 'metrics' }, { protocol: 'SCTP' }],
        },
      ],
    })
  },
}

export const Outgoing: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Direction'), 'OUT (egress)')
    await expect(form.getByText(/Remember to allow DNS/)).toBeVisible()
    await form.findByRole('option', { name: 'VM database' })
    await userEvent.selectOptions(form.getByLabelText('Applies to'), 'VM database')
    await userEvent.selectOptions(form.getByLabelText('Destination 1: kind'), 'IP / CIDR')
    await set(form, 'Destination 1: IP range', '2001:db8::/32')
    await userEvent.click(form.getByRole('button', { name: 'Remove port 1' }))
    await expect(form.getByText('No ports: every port and protocol is allowed.')).toBeVisible()
    await userEvent.click(add(form))
    await expect((await made()).spec).toEqual({ podSelector: oneVm('database'), policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '2001:db8::/32' } }] }] })
  },
}

/** An instance that no VirtualMachine owns, or one that is not listed yet. */
export const ForAnUnlistedVm: Story = {
  args: { vm: 'handmade' },
  async play() {
    const form = await open()
    await form.findByRole('option', { name: 'VM web-1' })
    await expect(form.getByLabelText('Applies to')).toHaveValue('handmade')
    await userEvent.click(add(form))
    await expect((await made()).spec!.podSelector).toEqual(oneVm('handmade'))
  },
}

/** No labels would mean every pod in the namespace, which is not what an empty field says. */
export const PodLabelsLeftEmpty: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Source 1: kind'), 'Pods with labels')
    for (const text of ['', ' , ', 'app', '=web', 'app=web=blue']) {
      await set(form, 'Source 1: pod labels', text)
      await expect(form.getByText('give the pod labels as key=value, separated by commas')).toBeVisible()
      await expect(add(form)).toBeDisabled()
    }
  },
}

export const Ranges: Story = {
  async play() {
    const form = await open()
    await userEvent.selectOptions(form.getByLabelText('Source 1: kind'), 'IP / CIDR')
    const wrong: Array<[string, string, RegExp]> = [
      ['', '', /“” is not an IP range/],
      ['999.1.1.1/8', '', /“999.1.1.1\/8” is not an IP range/],
      ['10.0.0.0/33', '', /“10.0.0.0\/33” is not an IP range/],
      ['2001:db8::1::/64', '', /is not an IP range/],
      ['192.0.2.7', '', /192.0.2.7\/32 is this one address/],
      ['2001:db8::7', '', /2001:db8::7\/128 is this one address/],
      ['10.0.0.0/8', '10.1.0.0', /10.1.0.0\/32 is this one address/],
      ['10.0.0.0/8', '10.1.0.0/16, 192.0.2.0/24', /192.0.2.0\/24 is not a part of 10.0.0.0\/8/],
      ['10.0.0.0/8', '2001:db8::/64', /is not a part of/],
    ]
    for (const [range, except, says] of wrong) {
      await set(form, 'Source 1: IP range', range)
      await set(form, 'Source 1: except these ranges', except)
      await waitFor(() => expect(form.getByText(says)).toBeVisible())
      await expect(add(form)).toBeDisabled()
    }
    await set(form, 'Source 1: IP range', '2001:db8::/32')
    await set(form, 'Source 1: except these ranges', '2001:db8:1::/48')
    await waitFor(() => expect(add(form)).toBeEnabled())
  },
}

export const Ports: Story = {
  async play() {
    const form = await open()
    for (const [text, says] of [['65536', /“65536” is not a port/], ['0', /“0” is not a port/], ['90-80', /the range 90-80 ends before it starts/], ['80-90-100', /is not a port/], ['80-', /is not a port/], ['80-70000', /is not a port/], ['a--b', /is not a port/], ['a-name-too-long-for-a-port', /is not a port/]] as const) {
      await set(form, 'Port 1: number, range or name', text)
      await waitFor(() => expect(form.getByText(says)).toBeVisible())
      await expect(add(form)).toBeDisabled()
    }
    for (const text of ['65535', '80-80', 'http-8080']) {
      await set(form, 'Port 1: number, range or name', text)
      await waitFor(() => expect(add(form)).toBeEnabled())
    }
  },
}

/** Beside "Any" the range would mean nothing, and the rule would let everybody in. */
export const AnyAndOthers: Story = {
  async play() {
    const form = await open()
    await userEvent.click(form.getByRole('button', { name: 'Add source' }))
    await set(form, 'Source 2: IP range', '10.0.0.0/8')
    await expect(form.getByText('“Any” already covers every address: remove it, or the other sources')).toBeVisible()
    await expect(add(form)).toBeDisabled()
    await userEvent.click(form.getByRole('button', { name: 'Remove source 1' }))
    await expect(form.getByLabelText('Source 1: IP range')).toHaveValue('10.0.0.0/8')
    await waitFor(() => expect(add(form)).toBeEnabled())
  },
}

const LONG = 'a-machine-whose-name-uses-all-of-the-sixty-three-letters-allowe'
/** Until someone types one, the name follows what the rule does, and stays unique. */
export const Name: Story = {
  args: { vm: LONG },
  parameters: { app: { objects: () => [...usualObjects(), vm(LONG)] } },
  async play() {
    const form = await open()
    const name = form.getByLabelText('Rule name') as HTMLInputElement
    await expect(name.value).toMatch(/^fw-a-machine-.*-in-[a-z0-9]{4}$/)
    await userEvent.selectOptions(form.getByLabelText('Direction'), 'OUT (egress)')
    await waitFor(() => expect(name.value).toMatch(/-out-[a-z0-9]{4}$/))
    await expect(name.value.length).toBeLessThan(64)
    await form.findByRole('option', { name: 'VM web-1' })
    await userEvent.selectOptions(form.getByLabelText('Applies to'), 'VM web-1')
    await waitFor(() => expect(name.value).toMatch(/^fw-web-1-out-[a-z0-9]{4}$/))
    await set(form, 'Rule name', 'Mine')
    await expect(form.getByText(/the name takes lowercase letters/)).toBeVisible()
    await set(form, 'Rule name', 'mine')
    await userEvent.selectOptions(form.getByLabelText('Direction'), 'IN (ingress)')
    await expect(name).toHaveValue('mine')
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.create': fail(422, 'Invalid', 'NetworkPolicy.networking.k8s.io is invalid: no') } } },
  async play() {
    const form = await open()
    await userEvent.click(add(form))
    await expect(await form.findByText(/is invalid: no/)).toBeVisible()
    await expect(add(form)).toBeEnabled()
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
    await userEvent.selectOptions(form.getByLabelText('Source 1: kind'), 'IP / CIDR')
  },
}
