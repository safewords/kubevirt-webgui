import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { NAMESPACE, usualObjects } from '@/test/fixtures/objects'
import { NAT, NAT_STATUS, applied, bridgedVm, bridgedVmi, natSetting, natStatus } from '@/test/fixtures/networks'
import { calls, fail, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import OffsubnetNat from './OffsubnetNat.vue'

const VM = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'scada' }
const VMI = { ...VM, resource: 'virtualmachineinstances' }
const setting = (text: string) => ({ spec: { template: { metadata: { annotations: { [NAT]: text } } } } })
const TWO = [{ name: 'lan', networkName: 'lan' }, { name: 'plant', networkName: 'plant' }]

/** The setting on the machine, and what the agent says about it. */
const objects = (text?: string, status?: string, networks?: typeof TWO) => () => [
  ...usualObjects(),
  bridgedVm('scada', text ? setting(text) : {}, networks),
  bridgedVmi('scada', { metadata: { annotations: { ...(text ? { [NAT]: text } : {}), ...(status ? { [NAT_STATUS]: status } : {}) } } }, networks),
]

const meta = {
  title: 'Network/OffsubnetNat',
  component: OffsubnetNat as never,
  render: panel(OffsubnetNat, { kind: 'vm', name: 'scada', namespace: NAMESPACE }),
  // As tall as it is: a page that scrolls is its container's to make reachable.
  parameters: { layout: 'padded', app: { objects: objects() } },
} satisfies Meta
export default meta
type Story = StoryObj

const on = async (canvas: any, name = 'lan') => {
  const box = await canvas.findByRole('checkbox', { name })
  await waitFor(() => expect(box).toBeEnabled())
  return box
}
const set = async (canvas: any, label: string, text: string) => {
  await userEvent.clear(canvas.getByLabelText(label))
  if (text) await userEvent.type(canvas.getByLabelText(label), text)
}
const saved = () => theCluster().get(VM).spec!.template.metadata.annotations?.[NAT]
const button = (canvas: any, name: string) => canvas.getByRole('button', { name })

/** Turn it on, get it wrong, put it right. */
export const SetUp: Story = {
  async play({ canvas }) {
    await userEvent.click(await on(canvas))
    await expect(canvas.getByLabelText('Guest address')).toHaveAttribute('placeholder', 'auto (192.0.2.120, from the guest agent)')
    await expect(canvas.getByLabelText('Client ranges')).toHaveAccessibleDescription('lan')
    await set(canvas, 'Client ranges', '10.1.0.0/24, 10.2.0.0/33')
    await expect(canvas.getByText('lan: 10.2.0.0/33 is not an IPv4 range')).toBeVisible()
    await expect(canvas.getByText('lan: Translate to must be an IPv4 address on the LAN')).toBeVisible()
    await expect(button(canvas, 'Save')).toBeDisabled()
    await set(canvas, 'Client ranges', '10.1.0.0/24, 10.2.0.0/24')
    await set(canvas, 'Translate to', '192.0.2.1')
    await set(canvas, 'Guest address', '192.0.2.120')
    await set(canvas, 'Gateway MAC', 'AA:BB:CC:00:11:22')
    await userEvent.click(button(canvas, 'Save'))
    await waitFor(() => expect(saved()).toBe('- interface: lan\n  clients: [10.1.0.0/24, 10.2.0.0/24]\n  guestIP: 192.0.2.120\n  snatTo: 192.0.2.1\n  gatewayMAC: aa:bb:cc:00:11:22\n'))
    // The running one too, so that it applies now.
    await waitFor(() => expect(theCluster().get(VMI).metadata.annotations?.[NAT]).toBe(saved()))
    await expect(await screen.findByText('The node agent applies it within a few seconds.')).toBeInTheDocument()
    await expect(await canvas.findByText(/^Waiting for the node agent/)).toBeVisible()
  },
}

export const Working: Story = {
  parameters: { app: { objects: objects(natSetting, natStatus([applied()])) } },
  async play({ canvas }) {
    await on(canvas)
    await expect(canvas.getByLabelText('Client ranges')).toHaveValue('10.1.0.0/24, 10.2.0.0/24')
    await expect(canvas.getByLabelText('Gateway MAC')).toHaveAttribute('placeholder', "auto (02:00:00:00:00:fe, from the node's ARP table)")
    await expect(canvas.getByText(/1m.* ago on heron/)).toBeVisible()
    await expect(canvas.getByText('12 connection(s) translated')).toBeVisible()
    const test = button(canvas, 'Test')
    await userEvent.click(test)
    await expect(await canvas.findByText(/^Applied on k6t-0a1b2c3d4e5; 12 connection\(s\) translated so far. Connect from a client in 10.1.0.0\/24, 10.2.0.0\/24/)).toBeVisible()
    await userEvent.click(test)
    await expect(await canvas.findByText(/^No new connections/)).toBeVisible()
    theCluster().change(VMI, { metadata: { annotations: { [NAT_STATUS]: natStatus([applied({ packets: 15 })]) } } })
    await userEvent.click(test)
    await expect(await canvas.findByText(/^Working: 3 new connection\(s\)/)).toBeVisible()
  },
}

/** Between looking and asking, things change: it is asked again, and says what it found. */
export const TestFindsSomethingElse: Story = {
  parameters: {
    app: {
      objects: objects(natSetting, natStatus([applied({ packets: undefined, clients: undefined })])),
      gateway: {
        'resource.get': (() => {
          const answers = [natStatus([]), natStatus([applied({ state: 'Pending', message: 'no address from the guest agent yet' })]), natStatus([applied({ state: 'Disabled' })]), natStatus([applied({ packets: undefined, clients: undefined })])]
          return ({ params, cluster }: any) => (params.name === 'scada' ? { ...cluster.get(params), metadata: { annotations: { [NAT_STATUS]: answers[calls('resource.get').length - 1] } } } : cluster.get(params))
        })(),
      },
    },
  },
  async play({ canvas }) {
    await on(canvas)
    await expect(canvas.getByText('0 connection(s) translated')).toBeVisible()
    for (const says of ['No report from the node agent yet.', 'Not applied: no address from the guest agent yet.', 'Not applied: Disabled.', /^Applied on k6t-0a1b2c3d4e5; 0 connection/]) {
      await userEvent.click(button(canvas, 'Test'))
      await expect(await canvas.findByText(says)).toBeVisible()
    }
  },
}

/** The machine stopped in the meantime. */
export const TestFails: Story = {
  parameters: { app: { objects: objects(natSetting, natStatus([applied()])), gateway: { 'resource.get': fail(404, 'NotFound', 'virtualmachineinstances "scada" not found') } } },
  async play({ canvas }) {
    await on(canvas)
    await userEvent.click(button(canvas, 'Test'))
    await expect(await canvas.findByText('Could not ask: virtualmachineinstances "scada" not found')).toBeVisible()
  },
}

/** Taking it away says what stops working, and for whom. */
export const Remove: Story = {
  parameters: { app: { objects: objects(natSetting, natStatus([applied()])) } },
  async play({ canvas }) {
    await userEvent.click(await on(canvas))
    await userEvent.click(button(canvas, 'Revert'))
    await expect(await on(canvas)).toBeChecked()
    await userEvent.click(await on(canvas))
    await userEvent.click(button(canvas, 'Remove'))
    const question = async () => within(await screen.findByRole('dialog', { name: 'Remove off-subnet client NAT' }))
    await expect((await question()).getByText(/Remove the setting from scada\? Clients in 10.1.0.0\/24, 10.2.0.0\/24 then reach/)).toBeVisible()
    await userEvent.click((await question()).getByRole('button', { name: 'Cancel' }))
    await expect(saved()).toBe(natSetting)
    await userEvent.click(button(canvas, 'Remove'))
    await userEvent.click((await question()).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(saved()).toBeUndefined())
    await expect(await screen.findByText('Off-subnet client NAT removed')).toBeInTheDocument()
  },
}

/** Ranges with a name, kept in this browser. */
export const Presets: Story = {
  parameters: { app: { objects: objects(natSetting) } },
  async play({ canvas }) {
    await on(canvas)
    await expect(canvas.queryByLabelText('Use a preset')).toBeNull()
    const save = async (name: string | null) => {
      await userEvent.click(button(canvas, 'Save preset'))
      const form = within(await screen.findByRole('dialog', { name: 'Save client ranges' }))
      if (name === null) return userEvent.click(form.getByRole('button', { name: 'Cancel' }))
      await userEvent.clear(form.getByLabelText('Name'))
      await userEvent.type(form.getByLabelText('Name'), name)
      await userEvent.click(form.getByRole('button', { name: 'Save preset' }))
    }
    await save(null)
    await save('  ')
    await expect(localStorage.getItem('kve.offsubnet.presets')).toBeNull()
    await save('Office')
    await canvas.findByRole('option', { name: 'Office' })
    await set(canvas, 'Client ranges', '10.9.0.0/16')
    await save('Office')
    await expect(await screen.findByText('Office: 10.9.0.0/16')).toBeInTheDocument()
    await expect(canvas.getAllByRole('option', { name: 'Office' })).toHaveLength(1)
    await set(canvas, 'Client ranges', '')
    await expect(button(canvas, 'Save preset')).toBeDisabled()
    await userEvent.selectOptions(canvas.getByLabelText('Use a preset'), 'Office')
    await expect(canvas.getByLabelText('Client ranges')).toHaveValue('10.9.0.0/16')
    await expect(canvas.getByLabelText('Use a preset')).toHaveValue('')
  },
}

/** Two networks: one failed, one is switched off, and the setting names a third that is gone. */
export const Troubles: Story = {
  parameters: {
    app: {
      objects: objects(
        `${natSetting}- interface: plant\n  clients: [10.3.0.0/16]\n  guestIP: 192.0.2.121\n  snatTo: 192.0.2.1\n  gatewayMAC: 02:00:00:00:00:fd\n  enabled: false\n- interface: gone\n  clients: [10.4.0.0/16]\n  snatTo: 192.0.2.1\n`,
        natStatus([{ interface: 'lan', state: 'Failed', message: 'no bridge for lan in the pod' }, { interface: 'plant', state: 'Disabled', message: '' }], { updated: undefined }),
        TWO,
      ),
    },
  },
  async play({ canvas }) {
    await on(canvas, 'plant')
    await expect(canvas.getByText('Failed: no bridge for lan in the pod')).toBeVisible()
    const [lan, plant] = canvas.getAllByRole('checkbox', { name: 'enabled' })
    await expect(lan).toBeChecked()
    await expect(plant).not.toBeChecked()
    await expect(canvas.getAllByLabelText('Gateway MAC')[1]).toHaveValue('02:00:00:00:00:fd')
    await expect(canvas.getByText(/The setting names gone, which this VM has no bridged/)).toBeVisible()
    await userEvent.click(plant)
    await userEvent.click(button(canvas, 'Save'))
    await waitFor(() => expect(saved()).not.toMatch(/enabled|gone/))
  },
}

/** Changes made elsewhere show, until someone starts typing here. */
export const ChangedElsewhere: Story = {
  parameters: { app: { objects: objects(natSetting) } },
  async play({ canvas }) {
    await on(canvas)
    theCluster().change(VM, setting(natSetting.replace('192.0.2.1\n', '192.0.2.2\n')))
    await waitFor(() => expect(canvas.getByLabelText('Translate to')).toHaveValue('192.0.2.2'))
    await set(canvas, 'Translate to', '192.0.2.3')
    theCluster().change(VM, setting(natSetting))
    await new Promise((r) => setTimeout(r, 50))
    await expect(canvas.getByLabelText('Translate to')).toHaveValue('192.0.2.3')
  },
}

/** Written by hand, not quite as documented. What can be read is shown, and nothing breaks. */
export const WrittenByHand: Story = {
  parameters: { app: { objects: objects('- null\n- lan\n- interface: lan\n  clients: 10.1.0.0/24\n  snatTo: 192.0.2.1\n', '{"state":"Pending"}') } },
  async play({ canvas }) {
    await on(canvas)
    await expect(canvas.getByLabelText('Client ranges')).toHaveValue('10.1.0.0/24')
    await expect(canvas.getByText('Pending')).toBeVisible()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(403, 'Forbidden', 'virtualmachines "scada" is forbidden: no') } } },
  async play({ canvas }) {
    await userEvent.click(await on(canvas))
    await set(canvas, 'Client ranges', '10.1.0.0/24')
    await set(canvas, 'Translate to', '192.0.2.1')
    await userEvent.click(button(canvas, 'Save'))
    await expect(await screen.findByText('virtualmachines "scada" is forbidden: no')).toBeInTheDocument()
    await waitFor(() => expect(button(canvas, 'Save')).toBeEnabled())
    await expect(canvas.getByLabelText('Client ranges')).toHaveValue('10.1.0.0/24')
  },
}

export const NotAllowed: Story = {
  parameters: { app: { objects: objects(natSetting), denied: ['patch virtualmachines'] } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('checkbox', { name: 'lan' })).toBeDisabled()
    await expect(canvas.getByLabelText('Client ranges')).toBeDisabled()
    await expect(canvas.queryByRole('button', { name: 'Save' })).toBeNull()
  },
}

/** Nothing runs, so there is no address to suggest and nobody to wait for. */
export const Stopped: Story = {
  parameters: { app: { objects: () => [...usualObjects(), bridgedVm('scada')] } },
  async play({ canvas }) {
    await userEvent.click(await on(canvas))
    await expect(canvas.getByLabelText('Guest address')).toHaveAttribute('placeholder', 'auto (from the guest agent)')
    await set(canvas, 'Client ranges', '10.1.0.0/24')
    await set(canvas, 'Translate to', '192.0.2.1')
    await userEvent.click(button(canvas, 'Save'))
    await expect(await screen.findByText('It applies when the VM starts.')).toBeInTheDocument()
    await expect(canvas.queryByText(/^Waiting for the node agent/)).toBeNull()
  },
}

/** Its networks were taken away, and the setting stayed behind. */
export const NothingBridged: Story = {
  parameters: { app: { objects: () => [...usualObjects(), bridgedVm('scada', { spec: { template: { metadata: { annotations: { [NAT]: natSetting } }, spec: { domain: { devices: { interfaces: null } }, networks: null } } } })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/The setting names lan, which this VM has no bridged Multus interface for/)).toBeVisible()
    await expect(canvas.queryByRole('checkbox')).toBeNull()
  },
}

/** An instance that no VirtualMachine owns. */
export const InstanceAlone: Story = {
  parameters: { app: { objects: () => [...usualObjects(), bridgedVmi('scada')] } },
  async play({ canvas }) {
    await expect(await canvas.findByRole('checkbox', { name: 'lan' })).not.toBeChecked()
  },
}

export const Phone: Story = { parameters: { app: { objects: objects(natSetting, natStatus([applied()])) } }, globals: { viewport: { value: 'phone320' } } }
