import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { condition, node, stoppedVm, usualObjects, vm, vmi, storageClass, pvc } from '@/test/fixtures/objects'
import { APP, closedAgain, opened, vmDialog } from '@/test/fixtures/machines'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import { HOST } from './placement'
import PlacementDialog from './PlacementDialog.vue'

const meta = {
  title: 'Virtual machine/PlacementDialog',
  component: PlacementDialog as never,
  render: vmDialog(PlacementDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const save = () => screen.getByRole('button', { name: 'Save' })
const spec = () => theCluster().get(APP).spec.template.spec
/** The usual cluster, with `web-1` placed by `template`. */
const placed = (template: object, extra: object = {}) => ({ objects: () => [...usualObjects().filter((o) => o.kind !== 'VirtualMachine' || o.metadata.name !== 'web-1'), vm('web-1', { ...extra, spec: { template: { spec: template } } })] })
const done = () => waitFor(() => expect(closed).toHaveBeenCalledWith(true))

export const PinToANode: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByLabelText('Pin to one node'))
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent('Choose a node')
    await user.selectOptions(screen.getByLabelText('Node'), 'kestrel')
    await expect(screen.getByRole('option', { name: 'plover (in maintenance)' })).toBeInTheDocument()
    await user.click(await screen.findByRole('checkbox', { name: /it still runs on kestrel/ }))
    await user.click(save())
    await done()
    await expect(spec()).not.toHaveProperty('nodeSelector')
    await expect(theCluster().get(APP).metadata.annotations).toMatchObject({ 'kubevirt-webgui/soft-placement': 'true' })
  },
}

/** Nothing of the pin is left behind, not even an empty rule. */
export const BackToAnyNode: Story = {
  parameters: { app: placed({ nodeSelector: { [HOST]: 'heron' } }) },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByLabelText('Node')).toHaveValue('heron')
    await user.click(screen.getByLabelText('Any node the scheduler picks'))
    await user.click(save())
    await done()
    await expect(spec()).not.toHaveProperty('nodeSelector')
    await expect(spec()).not.toHaveProperty('affinity')
  },
}

export const ByLabels: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: { app: placed({ nodeSelector: { zone: 'a', 'kubernetes.io/arch': 'amd64' } }) },
  async play() {
    const user = await realUser()
    await opened()
    await expect(screen.getByText('Matches now: no node')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Remove label zone' }))
    await expect(screen.getByRole('button', { name: 'Label' })).toHaveFocus()
    await expect(await screen.findByText('Matches now: heron, kestrel, plover')).toBeVisible()
    await user.keyboard('{Enter}')
    await user.fill(await screen.findByLabelText('Label 2, value'), 'west')
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent('A label needs a name')
    await user.fill(screen.getByLabelText('Label 2, name'), 'region')
    await user.click(save())
    await done()
    await expect(spec().nodeSelector).toEqual({ 'kubernetes.io/arch': 'amd64', region: 'west' })
  },
}

/** Labels chosen but none given is any node. */
export const NoLabels: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByLabelText('Nodes with these labels'))
    await user.click(save())
    await done()
    await expect(spec()).not.toHaveProperty('nodeSelector')
  },
}

/** A pin to a node that has left is shown, not a blank choice. */
export const NodeGone: Story = {
  parameters: {
    app: placed({
      nodeSelector: { [HOST]: 'osprey' },
      affinity: { nodeAffinity: { requiredDuringSchedulingIgnoredDuringExecution: { nodeSelectorTerms: [{ matchExpressions: [{ key: HOST, operator: 'In', values: ['heron', 'osprey'] }] }] } } },
    }),
  },
  async play() {
    await opened()
    await expect(await screen.findByRole('option', { name: 'osprey (not in the cluster)' })).toBeInTheDocument()
    await expect(screen.getByLabelText('Node')).toHaveValue('osprey')
    await expect(await screen.findByText(/Its affinity also limits it to heron, osprey \(not in the cluster\)/)).toBeVisible()
  },
}

export const NodesThatCannot: Story = {
  parameters: {
    app: {
      objects: () => [
        node('heron', { metadata: { labels: { 'kubevirt.io/schedulable': 'false' } } }),
        node('kestrel', { status: { conditions: [condition('Ready', 'Unknown')] } }),
        vm('web-1', { spec: { template: { spec: { nodeSelector: { [HOST]: 'heron' } } } } }),
      ],
    },
  },
  async play() {
    await opened()
    await expect(await screen.findByRole('option', { name: 'heron (cannot run VMs)' })).toBeInTheDocument()
    await expect(screen.getByRole('option', { name: 'kestrel (offline)' })).toBeInTheDocument()
  },
}

/** Soft placement that no longer applies does not stand in the way of a placement without a pin. */
export const DisksNotOnCeph: Story = {
  parameters: {
    app: {
      objects: () => [
        node('heron'),
        storageClass('local', { provisioner: 'rancher.io/local-path' }),
        pvc('web-1-root', { spec: { storageClassName: 'local' } }),
        vm('web-1', { metadata: { annotations: { 'kubevirt-webgui/soft-placement': 'true', 'kubevirt-webgui/strict-placement': `{"nodeSelector":{"${HOST}":"heron"}}` } } }),
      ],
    },
  },
  async play() {
    const user = await realUser()
    await opened()
    await expect(await screen.findByText(/Unavailable: disk root is on local/)).toBeVisible()
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent('Soft placement needs every disk on Ceph')
    await user.click(screen.getByLabelText('Any node the scheduler picks'))
    await expect(await screen.findByText(/There is no node pin to soften/)).toBeVisible()
    await user.click(save())
    await done()
    await expect(theCluster().get(APP).metadata.annotations).toEqual({})
  },
}

export const ChangedMeanwhile: Story = {
  async play() {
    const user = await realUser()
    await opened()
    theCluster().change(APP, { spec: { template: { spec: { nodeSelector: { zone: 'a' } } } } })
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent('It is now zone=a.')
    await expect(calls('resource.patch')).toEqual([])
    theCluster().change(APP, { spec: { template: { spec: { nodeSelector: null } } } })
    await user.click(save())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('It is now any node.'))
    await user.click(save())
    await done()
  },
}

/** A start that is waiting keeps the rules it was made with. */
export const StartPending: Story = {
  parameters: { app: { objects: () => [node('heron'), stoppedVm('web-1'), vmi('web-1', { status: { phase: 'Scheduling' } })] } },
  async play() {
    await opened()
    await expect(await screen.findByText(/has a start pending under the old rules/)).toBeVisible()
  },
}

export const NodesNotVisible: Story = {
  parameters: { app: { denied: ['list nodes'] } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(screen.getByLabelText('Pin to one node'))
    await expect(await screen.findByText(/You may not be allowed to list them/)).toBeVisible()
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(403, 'Forbidden', 'virtualmachines.kubevirt.io "web-1" is forbidden') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent(/is forbidden/)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Saving: Story = {
  parameters: { app: { gateway: { 'resource.patch': never } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(save())
    await expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
  },
}

export const Closed: Story = { play: closedAgain }
