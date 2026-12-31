import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { condition, node, vm, vmi } from '@/test/fixtures/objects'
import { APP, INSTANCE, closedAgain, opened, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import MigrateDialog from './MigrateDialog.vue'

const meta = {
  title: 'Virtual machine/MigrateDialog',
  component: MigrateDialog as never,
  render: vmDialog(MigrateDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const NODE = { apiVersion: 'v1', resource: 'nodes', name: 'kestrel' }
const migrate = () => screen.getByRole('button', { name: 'Migrate' })
const choice = (name: string | RegExp) => screen.getByRole('radio', { name })
/** A node with this host CPU, supporting these models. */
function machine(name: string, host: string, models: string[] = [], labels: object = {}) {
  const made = node(name)
  const supported = Object.fromEntries([`host-model-cpu.node.kubevirt.io/${host}`, ...models.map((m) => `cpu-model.node.kubevirt.io/${m}`)].map((label) => [label, 'true']))
  made.metadata.labels = { 'kubevirt.io/schedulable': 'true', ...supported, ...labels }
  return made
}

export const ToANode: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByRole('group', { name: 'Target node' })).toBeVisible()
    await expect(await screen.findByRole('radio', { name: /plover.*in maintenance/ })).toBeDisabled()
    await expect(screen.queryByRole('radio', { name: /heron/ })).toBeNull()
    await user.click(choice(/kestrel.*guest/))
    await user.click(migrate())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('vm.migrate')).toEqual([expect.objectContaining({ name: 'web-1', targetNode: 'kestrel' })])
  },
}

export const Anywhere: Story = {
  globals: { viewport: { value: 'phone320' } },
  async play() {
    const user = await realUser()
    await opened()
    await expect(choice(/Automatic/)).toBeChecked()
    await user.click(migrate())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(calls('vm.migrate')[0].targetNode).toBeUndefined()
  },
}

/** The node chosen goes into maintenance, then away, while the dialog is open. */
export const TargetLost: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(await screen.findByRole('radio', { name: /kestrel/ }))
    theCluster().change(NODE, { spec: { unschedulable: true } })
    await expect(await screen.findByText(/kestrel cannot take it any more: in maintenance/)).toBeVisible()
    await expect(migrate()).toBeDisabled()
    theCluster().delete(NODE)
    await expect(await screen.findByText(/it is no longer in the cluster/)).toBeVisible()
    await user.click(choice(/Automatic/))
    await expect(migrate()).toBeEnabled()
  },
}

/** It gets there by itself, or by someone else's hand. */
export const ThereAlready: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(await screen.findByRole('radio', { name: /kestrel/ }))
    theCluster().change(INSTANCE, { status: { nodeName: 'kestrel' } })
    await expect(await screen.findByText(/the VM is there already/)).toBeVisible()
  },
}

export const UnderWay: Story = {
  parameters: { app: { objects: () => [node('heron'), node('kestrel'), vm('web-1'), vmi('web-1', { status: { migrationState: { completed: false } } })] } },
  async play() {
    await opened()
    await expect(screen.getByText(/It is being migrated already/)).toBeVisible()
    await expect(migrate()).toBeDisabled()
  },
}

export const Paused: Story = {
  args: { on: { kind: 'vm', name: 'windows-lab', namespace: 'lab' } },
  async play() {
    await opened()
    await expect(screen.getByText('Only a running VM can be migrated, and this one is paused.')).toBeVisible()
    await expect(migrate()).toBeDisabled()
  },
}

/** Judged by the rules it was started with, not by those waiting for a restart. */
export const EveryNodeRuledOut: Story = {
  parameters: {
    app: {
      objects: () => [
        machine('heron', 'Skylake', ['Nehalem', 'Westmere']),
        machine('kestrel', 'EPYC', ['Nehalem', 'Westmere', 'EPYC']),
        machine('plover', 'Skylake', ['Nehalem', 'Westmere'], { zone: 'b' }),
        node('merlin', { status: { conditions: [condition('Ready', 'False')] } }),
        node('hobby', { metadata: { labels: { 'kubevirt.io/schedulable': 'false' } } }),
        vm('web-1', { spec: { template: { spec: { nodeSelector: { rack: 'new' } } } } }),
        vmi('web-1', {
          spec: { nodeSelector: null, affinity: { nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'zone', operator: 'DoesNotExist' }] }] } } } },
          status: { conditions: [condition('LiveMigratable', 'False', 'DisksNotLiveMigratable', 'disk root is not shared')] },
        }),
      ],
    },
  },
  async play() {
    await opened()
    await expect(await screen.findByText('No node can take this VM')).toBeVisible()
    await expect(screen.getByText(/such as/)).toHaveTextContent('Nehalem, Westmere')
    await expect(choice(/kestrel.*different host CPU \(EPYC ≠ Skylake\)/)).toBeDisabled()
    await expect(choice(/plover.*excluded by the VM's affinity/)).toBeDisabled()
    await expect(choice(/merlin.*offline/)).toBeDisabled()
    await expect(choice(/hobby.*cannot run VMs/)).toBeDisabled()
    await expect(screen.getByText('disk root is not shared')).toBeVisible()
    await expect(screen.getByText(/no \(DisksNotLiveMigratable\)/)).toBeVisible()
  },
}

export const NamedCpuModel: Story = {
  parameters: {
    app: {
      objects: () => [
        node('heron', { metadata: { labels: { rack: 'old' } } }),
        node('kestrel', { metadata: { labels: { rack: 'old', 'cpu-model.node.kubevirt.io/Westmere': 'true' } } }),
        node('plover', { metadata: { labels: { rack: 'old' } } }),
        node('osprey', { metadata: { labels: { rack: null } } }),
        vm('web-1'),
        vmi('web-1', { spec: { nodeSelector: { rack: 'old' }, domain: { cpu: { model: 'Westmere' } } }, status: { conditions: [condition('LiveMigratable', 'False')] } }),
      ],
    },
  },
  async play() {
    await opened()
    await expect(await screen.findByRole('radio', { name: /plover.*does not support CPU model Westmere/ })).toBeDisabled()
    await expect(choice(/osprey.*excluded by the VM's node selector/)).toBeDisabled()
    await expect(choice(/kestrel.*0 guests/)).toBeEnabled()
    await expect(screen.getByText(/the migration will fail/)).toBeVisible()
  },
}

export const OnlyNode: Story = {
  parameters: { app: { objects: () => [node('heron'), vm('web-1'), vmi('web-1', { status: { nodeName: null, conditions: [condition('Ready')] } })] } },
  async play() {
    await opened()
    theCluster().delete({ apiVersion: 'v1', resource: 'nodes', name: 'heron' })
    await expect(await screen.findByText('The cluster has no other node to move it to.')).toBeVisible()
    await expect(screen.getByText('not known yet')).toBeVisible()
  },
}

/** Nothing is set about its CPU, and there is one other node, which has another. Then the VM stops. */
export const StopsMeanwhile: Story = {
  parameters: { app: { objects: () => [machine('heron', 'Skylake', [], { 'kubevirt.io/schedulable': 'false' }), machine('kestrel', 'EPYC', ['Westmere']), vm('web-1'), vmi('web-1', { spec: { domain: { cpu: null } } })] } },
  async play() {
    await opened()
    await expect(await screen.findByText('No node can take this VM')).toBeVisible()
    await expect(choice(/kestrel.*different host CPU/)).toBeDisabled()
    await expect(screen.queryByText(/such as/)).toBeNull()
    theCluster().delete(INSTANCE)
    theCluster().change(APP, { status: { printableStatus: 'Stopped' } })
    await expect(await screen.findByText(/this one is stopped/)).toBeVisible()
    await expect(migrate()).toBeDisabled()
  },
}

export const NodesNotVisible: Story = {
  parameters: { app: { denied: ['list nodes'] } },
  async play() {
    await opened()
    await expect(await screen.findByText(/You may not list the nodes/)).toBeVisible()
    await expect(migrate()).toBeEnabled()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'vm.migrate': fail(409, 'Conflict', 'in-flight migration detected') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(migrate())
    await expect(await screen.findByRole('alert')).toHaveTextContent('in-flight migration detected')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Starting: Story = {
  parameters: { app: { gateway: { 'vm.migrate': never } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(migrate())
    await expect(await screen.findByRole('button', { name: 'Starting…' })).toBeDisabled()
  },
}

export const Closed: Story = { play: closedAgain }
