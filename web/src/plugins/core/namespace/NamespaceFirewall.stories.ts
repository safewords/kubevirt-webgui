import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects, vm } from '@/test/fixtures/objects'
import { ALL_VMS, namespaceObjects, networkPolicy, oneVm } from '@/test/fixtures/namespaces'
import { calls, never, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NamespaceFirewall from './NamespaceFirewall.vue'

const meta = {
  title: 'Namespace/NamespaceFirewall',
  component: NamespaceFirewall as never,
  render: panel(NamespaceFirewall, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { objects: namespaceObjects } },
} satisfies Meta
export default meta
type Story = StoryObj

const POLICIES = { apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: NAMESPACE }
const LONG = 'a-machine-whose-name-uses-all-of-the-sixty-three-letters-allowed'
const ofVm = (name: string) => ({ on: { kind: 'vm', name, namespace: NAMESPACE }, vm: name })
const enabled = async (canvas: any, name: string) => {
  const button = await canvas.findByRole('button', { name })
  await waitFor(() => expect(button).toBeEnabled())
  return button
}
const question = async (name: string) => within(await screen.findByRole('dialog', { name }))

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('row', { name: /^IN all VMs DROP all \(no allow rules\) fw-vms-default-drop-in default policy: DROP in/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /^IN VM web-1 192.0.2.0\/24 except 192.0.2.128\/25 TCP\/443, TCP\/8000-8080 allow-web the site/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /^OUT VM database ns lab \/ all pods all ports database-out/ })).toBeVisible()
    await userEvent.click(await enabled(canvas, 'Add rule'))
    await expect(await screen.findByRole('dialog', { name: `Add firewall rule in ${NAMESPACE}` })).toBeVisible()
  },
}

/** What the API fills in may be missing from what someone wrote. */
export const LeftOut: Story = {
  parameters: {
    app: {
      objects: () => [
        ...usualObjects(),
        networkPolicy('bare', { podSelector: {} }),
        networkPolicy('both', { podSelector: {}, egress: [{}] }),
        networkPolicy('out', { podSelector: {}, policyTypes: ['Egress'] }),
        networkPolicy('several', { podSelector: {}, ingress: [{ from: [{ podSelector: { matchLabels: { app: 'web' } } }, { ipBlock: { cidr: '2001:db8::/32' } }], ports: [{ protocol: 'UDP' }] }] }),
      ],
    },
  },
  async play({ canvas }) {
    const rows = async (name: string) => (await canvas.findAllByRole('row', { name: new RegExp(` ${name}`) })).map((r: HTMLElement) => r.textContent)
    await expect(await rows('bare')).toEqual(['INall podsDROP all (no allow rules)bare'])
    await expect(await rows('both')).toEqual(['INall podsDROP all (no allow rules)both', 'OUTall podsanyall portsboth'])
    await expect(await rows('out')).toEqual(['OUTall podsDROP all (no allow rules)out'])
    await expect(await rows('several')).toEqual(['INall podsapp=web; 2001:db8::/32UDPseveral'])
  },
}

export const DropIncoming: Story = {
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No policies: all traffic is allowed (policy ACCEPT)')).toBeVisible()
    await userEvent.click(await enabled(canvas, 'Default DROP in'))
    await expect((await question('Drop incoming traffic')).getByText(/Drop all traffic to every VM in virtual-machines \(3 VMs now, and those created later\)/)).toBeVisible()
    await userEvent.click((await question('Drop incoming traffic')).getByRole('button', { name: 'Cancel' }))
    await expect(calls('resource.create')).toEqual([])
    await userEvent.click(canvas.getByRole('button', { name: 'Default DROP in' }))
    await userEvent.click((await question('Drop incoming traffic')).getByRole('button', { name: 'Drop incoming traffic' }))
    await expect(await canvas.findByText('DROP all (no allow rules)')).toBeVisible()
    await expect(theCluster().list(POLICIES)[0].spec).toEqual({ podSelector: ALL_VMS, policyTypes: ['Ingress'] })
  },
}

export const Delete: Story = {
  async play({ canvas }) {
    await userEvent.click(await enabled(canvas, 'Delete allow-web'))
    await expect((await question('Delete firewall policy')).getByText(/Delete the NetworkPolicy allow-web with all of its rules\? It applies to 1 VM in virtual-machines/)).toBeVisible()
    await userEvent.click((await question('Delete firewall policy')).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Delete fw-vms-default-drop-in' }))
    await expect((await question('Delete firewall policy')).getByText(/It applies to 3 VMs/)).toBeVisible()
    await userEvent.click((await question('Delete firewall policy')).getByRole('button', { name: 'Delete policy' }))
    await waitFor(() => expect(calls('resource.delete')).toEqual([{ ...POLICIES, name: 'fw-vms-default-drop-in' }]))
    await waitFor(() => expect(canvas.queryByText('fw-vms-default-drop-in')).toBeNull())
  },
}

export const Yaml: Story = {
  async play({ canvas }) {
    await userEvent.click(await canvas.findByRole('button', { name: 'View or edit the YAML of allow-web' }))
    await expect(await screen.findByRole('dialog', { name: 'NetworkPolicy allow-web' })).toBeVisible()
  },
}

/** Seen from one VM: those that select its pod, by whatever they select it. */
export const OfOneVm: Story = {
  args: ofVm('web-1'),
  parameters: {
    app: {
      objects: () => [
        ...namespaceObjects().filter((o) => o.kind !== 'VirtualMachine' || o.metadata.name !== 'web-1'),
        vm('web-1', { spec: { template: { metadata: { labels: { tier: 'front' } } } } }),
        networkPolicy('everything', { podSelector: {} }),
        networkPolicy('front', { podSelector: { matchLabels: { tier: 'front' } } }),
        networkPolicy('two-of-them', { podSelector: { matchExpressions: [{ key: 'vm.kubevirt.io/name', operator: 'In', values: ['web-1', 'database'] }] } }),
        networkPolicy('all-but-web', { podSelector: { matchLabels: { 'kubevirt.io': 'virt-launcher' }, matchExpressions: [{ key: 'vm.kubevirt.io/name', operator: 'NotIn', values: ['web-1'] }] } }),
        networkPolicy('only-some-label', { podSelector: { matchExpressions: [{ key: 'app', operator: 'Exists' }] } }),
      ],
    },
  },
  async play({ canvas }) {
    await canvas.findByText('allow-web')
    await expect(canvas.getByText(/that apply to web-1/)).toBeVisible()
    const shown = canvas.getAllByRole<HTMLTableRowElement>('row').slice(1).map((row) => row.cells[4].textContent)
    await expect(shown.sort()).toEqual(['allow-web', 'everything', 'front', 'fw-vms-default-drop-in', 'two-of-them'])
  },
}

export const DropForOneVm: Story = {
  args: ofVm('web-1'),
  parameters: { app: { objects: usualObjects } },
  async play({ canvas }) {
    await userEvent.click(await enabled(canvas, 'Default DROP in'))
    await expect((await question('Drop incoming traffic')).getByText(/Drop all traffic to the VM web-1, except/)).toBeVisible()
    await userEvent.click((await question('Drop incoming traffic')).getByRole('button', { name: 'Drop incoming traffic' }))
    await waitFor(() => expect(theCluster().list(POLICIES)[0]).toMatchObject({ metadata: { name: 'fw-web-1-default-drop-in' }, spec: { podSelector: oneVm('web-1') } }))
  },
}

/** The end of the name, which says what the policy does, survives a long one. */
export const DropForALongName: Story = {
  args: ofVm(LONG.slice(0, 63)),
  parameters: { app: { objects: () => [...usualObjects(), vm(LONG.slice(0, 63))] } },
  globals: { viewport: { value: 'phone320' } },
  async play({ canvas }) {
    await userEvent.click(await enabled(canvas, 'Default DROP in'))
    await userEvent.click((await question('Drop incoming traffic')).getByRole('button', { name: 'Drop incoming traffic' }))
    await waitFor(() => expect(theCluster().list(POLICIES)[0]?.metadata.name).toMatch(/^fw-a-machine-.*[a-z0-9]-default-drop-in$/))
    await expect(theCluster().list(POLICIES)[0].metadata.name.length).toBeLessThan(64)
  },
}

export const Loading: Story = {
  parameters: { app: { gateway: { 'watch networkpolicies': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['create networkpolicies', 'delete networkpolicies'] } },
  async play({ canvas }) {
    await canvas.findByText('allow-web')
    for (const name of ['Default DROP in', 'Add rule', 'Delete allow-web']) await expect(canvas.getByRole('button', { name })).toBeDisabled()
  },
}

export const CannotRead: Story = {
  parameters: { app: { denied: ['list networkpolicies'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the firewall rules')).toBeVisible()
    const before = calls('watch').length
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls('watch').length).toBeGreaterThan(before))
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
