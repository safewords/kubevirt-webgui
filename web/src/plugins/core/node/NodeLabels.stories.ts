import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { ago, node, usualObjects } from '@/test/fixtures/objects'
import { calls, fail, theCluster } from '@/test/gateway'
import { panel } from '@/test/story'
import NodeLabels from './NodeLabels.vue'

const HERON = { apiVersion: 'v1', resource: 'nodes', name: 'heron' }
const with_ = (extra: object) => () => [...usualObjects().filter((o) => o.kind !== 'Node'), node('heron', extra)]
const gpu = { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' }
const slow = { key: 'example.com/slow-disk', effect: 'PreferNoSchedule' }
const pressure = { key: 'node.kubernetes.io/disk-pressure', effect: 'NoSchedule', timeAdded: ago(1000) }
const labelled = { metadata: { labels: { 'example.com/rack': 'r12', zone: 'north' } }, spec: { taints: [gpu, slow] } }

const meta = {
  title: 'Node/NodeLabels',
  component: NodeLabels as never,
  render: panel(NodeLabels, { kind: 'node', name: 'heron' }),
  parameters: { layout: 'fullscreen', app: { objects: with_(labelled) } },
} satisfies Meta
export default meta
type Story = StoryObj

const taints = () => theCluster().get(HERON).spec.taints
const section = (canvas: any, name: string) => within(canvas.getByRole('region', { name }))
const confirmIt = async (name: string) => userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))
const ready = async (canvas: any, label: string) => {
  const field = await canvas.findByLabelText(label)
  await waitFor(() => expect(field).toBeEnabled())
  return field as HTMLInputElement
}

export const Labels: Story = {
  async play({ canvas }) {
    const key = await ready(canvas, 'Key of the new label')
    await userEvent.type(key, 'example.com/row{Enter}')
    await userEvent.type(canvas.getByLabelText('Value of the new label'), 'b')
    await waitFor(() => expect(canvas.getByRole('cell', { name: 'example.com/row' })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: 'Remove zone' }))
    await expect(await screen.findByText(/Remove zone from heron\? Workloads that select nodes by it/)).toBeVisible()
    await confirmIt('Cancel')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove zone' }))
    await confirmIt('Remove')
    await waitFor(() => expect(canvas.queryByRole('cell', { name: 'zone' })).toBeNull())
    await expect(calls('resource.patch').map((c) => c.patch.metadata.labels)).toEqual([{ 'example.com/row': '' }, { zone: null }])
  },
}

export const AutomaticLabels: Story = {
  async play({ canvas }) {
    await ready(canvas, 'Key of the new label')
    await userEvent.click(canvas.getByRole('checkbox', { name: /Show 8 automatic labels/ }))
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Filter labels' }), 'schedul')
    await expect(section(canvas, 'Labels').getAllByRole('row')).toHaveLength(3)
    await userEvent.click(canvas.getByRole('button', { name: 'Remove kubevirt.io/schedulable' }))
    await expect(await screen.findByText(/maintained automatically and will likely be restored/)).toBeVisible()
    await confirmIt('Cancel')
    await userEvent.type(canvas.getByRole('searchbox', { name: 'Filter labels' }), '-nothing')
    await expect(await canvas.findByText('No labels to show')).toBeVisible()
  },
}

/** What the API server would refuse is said before asking it. */
export const WhatIsNotALabel: Story = {
  async play({ canvas }) {
    const key = await ready(canvas, 'Key of the new label')
    const value = canvas.getByLabelText('Value of the new label')
    const add = section(canvas, 'Labels').getByRole('button', { name: 'Add' })
    for (const wrong of ['has space', 'a/b/c', '-dash', 'k'.repeat(64), `${'d'.repeat(254)}/k`]) {
      await userEvent.clear(key)
      await userEvent.type(key, wrong)
      await expect(await canvas.findByText(/A key is letters/)).toBeVisible()
      await userEvent.type(key, '{Enter}')
      await expect(add).toBeDisabled()
    }
    await userEvent.clear(key)
    await userEvent.type(key, 'example.com/ok')
    await userEvent.type(value, 'v'.repeat(64))
    await expect(await canvas.findByText(/A value is letters/)).toBeVisible()
    await userEvent.type(value, '{Backspace}')
    await waitFor(() => expect(add).toBeEnabled())
    const taint = canvas.getByLabelText('Value of the new taint')
    await userEvent.type(canvas.getByLabelText('Key of the new taint'), 'dedicated')
    await userEvent.type(taint, 'v'.repeat(64))
    await expect(section(canvas, 'Taints').getByRole('button', { name: 'Add' })).toBeDisabled()
    await userEvent.type(taint, '{Enter}')
    await expect(calls('resource.patch')).toEqual([])
  },
}

/** The same key and effect again changes the value, and Enter does it. */
export const AddATaint: Story = {
  async play({ canvas }) {
    await userEvent.type(await ready(canvas, 'Key of the new taint'), 'dedicated')
    await userEvent.type(canvas.getByLabelText('Value of the new taint'), 'storage{Enter}')
    await waitFor(() => expect(taints()).toEqual([slow, { ...gpu, value: 'storage' }]))
    await waitFor(() => expect(canvas.getByLabelText('Key of the new taint')).toHaveValue(''))
    await expect(canvas.getByLabelText('Value of the new taint')).toHaveValue('')
  },
}

/** This one empties the node. */
export const NoExecute: Story = {
  async play({ canvas }) {
    await userEvent.type(await ready(canvas, 'Key of the new taint'), 'maintenance')
    await userEvent.selectOptions(canvas.getByLabelText('Effect of the new taint'), 'NoExecute')
    await expect(await canvas.findByText('1 VM on this node now.')).toBeVisible()
    const add = section(canvas, 'Taints').getByRole('button', { name: 'Add' })
    await userEvent.click(add)
    await expect(await screen.findByText(/Virtual machines are shut down unless they are migrated first.\s+1 VM on this node now/)).toBeVisible()
    await confirmIt('Cancel')
    await expect(taints()).toHaveLength(2)
    await userEvent.click(add)
    await confirmIt('Add taint')
    await waitFor(() => expect(taints()).toEqual([gpu, slow, { key: 'maintenance', effect: 'NoExecute' }]))
  },
}

/** Kubernetes puts one of its own at the front while the question is on the screen. */
export const RemoveWhileTheListChanges: Story = {
  async play({ canvas }) {
    await ready(canvas, 'Key of the new taint')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove dedicated:NoSchedule' }))
    await expect(await screen.findByText('Remove dedicated=gpu:NoSchedule from heron?')).toBeVisible()
    theCluster().change(HERON, { spec: { taints: [pressure, gpu, slow] } })
    await expect(await canvas.findByRole('cell', { name: pressure.key })).toBeInTheDocument()
    await confirmIt('Remove')
    await waitFor(() => expect(taints()).toEqual([pressure, slow]))
  },
}

/** The same while a new one is being confirmed. */
export const AddWhileTheListChanges: Story = {
  async play({ canvas }) {
    await userEvent.type(await ready(canvas, 'Key of the new taint'), 'maintenance')
    await userEvent.selectOptions(canvas.getByLabelText('Effect of the new taint'), 'NoExecute')
    await userEvent.click(section(canvas, 'Taints').getByRole('button', { name: 'Add' }))
    await screen.findByRole('dialog')
    theCluster().change(HERON, { spec: { taints: [pressure, gpu, slow] } })
    await confirmIt('Add taint')
    await waitFor(() => expect(taints()).toEqual([pressure, gpu, slow, { key: 'maintenance', effect: 'NoExecute' }]))
  },
}

/** Somebody writes at the same moment, once: it is tried again on what they left. */
let refusals = 0
export const Conflict: Story = {
  parameters: {
    app: {
      gateway: {
        'resource.patch': ({ params, cluster }: any) => {
          if (params.patch.metadata.resourceVersion !== cluster.get(params).metadata.resourceVersion || !refusals++) {
            cluster.change(HERON, { spec: { taints: [pressure, gpu, slow] } })
            throw { code: 'Conflict', status: 409, message: 'the object has been modified' }
          }
          return cluster.patch(params, params.patch)
        },
      },
    },
  },
  async play({ canvas }) {
    refusals = 0
    await ready(canvas, 'Key of the new taint')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove example.com/slow-disk:PreferNoSchedule' }))
    await confirmIt('Remove')
    await waitFor(() => expect(taints()).toEqual([pressure, gpu]))
    await expect(calls('resource.patch')).toHaveLength(2)
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(403, 'Forbidden', 'nodes "heron" is forbidden: no') } } },
  async play({ canvas }) {
    await userEvent.type(await ready(canvas, 'Key of the new taint'), 'dedicated{Enter}')
    await waitFor(() => expect(screen.getByText('nodes "heron" is forbidden: no')).toBeVisible())
    // What was typed stays, to try again.
    await expect(canvas.getByLabelText('Key of the new taint')).toHaveValue('dedicated')
    await userEvent.type(canvas.getByLabelText('Key of the new label'), 'rack{Enter}')
    await waitFor(() => expect(screen.getAllByText('nodes "heron" is forbidden: no')).toHaveLength(2))
    await expect(canvas.getByLabelText('Key of the new label')).toHaveValue('rack')
  },
}

/** The last one goes: the list itself is taken away. */
export const LastTaint: Story = {
  parameters: { app: { objects: with_({ spec: { taints: [{ key: 'only', effect: 'NoExecute' }] } }), denied: ['list virtualmachineinstances'] } },
  async play({ canvas }) {
    await ready(canvas, 'Key of the new taint')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove only:NoExecute' }))
    await confirmIt('Cancel')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove only:NoExecute' }))
    await confirmIt('Remove')
    await expect(await canvas.findByText('No taints')).toBeVisible()
    await expect(calls('resource.patch')[0].patch.spec).toEqual({ taints: null })
    await userEvent.type(canvas.getByLabelText('Key of the new taint'), 'drain')
    await userEvent.selectOptions(canvas.getByLabelText('Effect of the new taint'), 'NoExecute')
    await userEvent.type(canvas.getByLabelText('Key of the new taint'), '{Enter}')
    await expect(await screen.findByText(/migrated first\.\s+You may not see every VM on this node/)).toBeVisible()
  },
}

/** Nothing on it at all, and the first taint makes the list. */
export const Bare: Story = {
  parameters: { app: { objects: with_({ metadata: { labels: null }, spec: { taints: null } }) } },
  async play({ canvas }) {
    await userEvent.type(await ready(canvas, 'Key of the new taint'), 'dedicated{Enter}')
    await expect(await canvas.findByText('No labels to show')).toBeVisible()
    await waitFor(() => expect(taints()).toEqual([{ key: 'dedicated', effect: 'NoSchedule' }]))
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['patch nodes'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/You can view this node's labels and taints but not change them/)).toBeVisible()
    for (const button of canvas.getAllByRole('button')) await expect(button).toBeDisabled()
  },
}

export const Phone: Story = {
  parameters: { app: { objects: with_({ ...labelled, metadata: { labels: { [`example.com/${'a-long-label-'.repeat(4)}end`]: 'and-a-long-value-'.repeat(3) + 'end' } } }) } },
  globals: { viewport: { value: 'phone320' } },
}
