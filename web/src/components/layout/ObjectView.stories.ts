import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { faBox, faBolt, faSliders, faTerminal } from '@fortawesome/free-solid-svg-icons'
import { defineComponent, h, ref } from 'vue'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { KObject } from '@/api/types'
import { install, type ObjectContext, type PluginApi } from '@/plugins/registry'
import { dataVolume, node, usualObjects, vmi } from '@/test/fixtures/objects'
import { PHONE, wentTo, withAddress } from '@/test/fixtures/shell'
import { calls, theCluster } from '@/test/gateway'
import ObjectView from './ObjectView.vue'

/** A made-up kind of object with the panels and actions a story is about. */
const plugin = (setup: (api: PluginApi) => void) => () => install({ id: 'boxes', name: 'Boxes', setup }, 'external', (spec) => spec !== 'missing')
const Panel = defineComponent((props: { ctx: ObjectContext }) => () => h('p', { class: 'p-4' }, `Panel of ${props.ctx.name || 'nothing'}`), { props: ['ctx'] })
const action = { kind: 'box', icon: faBolt }
const box = (api: PluginApi) => api.kind({ id: 'box', title: 'USB Box', icon: faBox, scope: 'none' })

const meta = {
  title: 'Layout/ObjectView',
  component: ObjectView,
  parameters: { layout: 'fullscreen' },
  render: withAddress(ObjectView, 'div'),
  args: { kind: 'node', name: 'heron', panel: 'events' },
} satisfies Meta<typeof ObjectView>
export default meta
type Story = StoryObj<typeof meta>

const panels = () => within(screen.getByRole('navigation', { name: /^Panels of/ }))
const button = (name: string | RegExp) => screen.findByRole('button', { name })

/** The panels down the side say which one is on screen; each has its own address and title. */
export const Node: Story = {
  async play() {
    await expect(await screen.findByRole('heading', { level: 1, name: "Node 'heron'" })).toBeVisible()
    await expect(panels().getByRole('link', { name: 'Events' })).toHaveAttribute('aria-current', 'page')
    await expect(document.title).toBe('heron · Events · kubevirt-webgui')
    await userEvent.click(panels().getByRole('link', { name: 'Pods' }))
    await wentTo('/c/node/heron/pods')
  },
}

/** An address without a panel, or with one that is gone, shows the first. */
export const UnknownPanel: Story = {
  args: { kind: 'box', name: undefined, panel: 'gone' },
  beforeEach: plugin((api) => {
    box(api)
    api.panel({ id: 'first', kind: 'box', title: 'First', icon: faSliders, component: Panel })
    api.panel({ id: 'grouped', kind: 'box', title: 'Grouped', icon: faSliders, component: Panel, group: 'More of it' })
    api.panel({ id: 'grouped-2', kind: 'box', title: 'Also grouped', icon: faSliders, component: Panel, group: 'More of it' })
    api.panel({ id: 'needs', kind: 'box', title: 'Not served', icon: faSliders, component: Panel, requires: ['missing'] })
    api.panel({ id: 'when', kind: 'box', title: 'Not now', icon: faSliders, component: Panel, when: () => false })
  }),
  async play() {
    await expect(panels().getAllByRole('link').map((a) => a.textContent)).toEqual(['First', 'Grouped', 'Also grouped'])
    await expect(screen.getAllByText('More of it')).toHaveLength(1)
    await expect(screen.getByText('Panel of nothing')).toBeVisible()
    await expect(document.title).toBe('USB Box · First · kubevirt-webgui')
  },
}

const ran = fn()
let finish = () => {}
const allowedLater = ref(false)
/** What an action may be: plain, greyed out, hidden, not permitted, failing, slow. */
export const Actions: Story = {
  args: { kind: 'box', name: 'one', panel: undefined },
  parameters: { app: { denied: ['delete boxes'] } },
  beforeEach: () => {
    ran.mockClear()
    allowedLater.value = false
    plugin((api) => {
      box(api)
      api.panel({ id: 'first', kind: 'box', title: 'First', icon: faSliders, component: Panel })
      api.action({ ...action, id: 'slow', title: (ctx) => `Open ${ctx.name}`, run: () => (ran('slow'), new Promise<void>((resolve) => (finish = resolve))) })
      api.action({ ...action, id: 'fails', title: 'Break', danger: true, run: () => Promise.reject(new Error('it is stuck')) })
      api.action({ ...action, id: 'grey', title: 'Close', enabled: () => allowedLater.value, run: () => ran('grey') })
      api.action({ ...action, id: 'hidden', title: 'Hidden', visible: () => false, run: ran })
      api.action({ ...action, id: 'needs', title: 'Not served', requires: ['missing'], run: ran })
      api.action({ ...action, id: 'destroy', title: 'Destroy', access: () => ({ verb: 'delete', resource: 'boxes' }), run: ran })
      api.action({ ...action, id: 'power', group: 'power', title: 'Shut', access: () => [{ verb: 'update', resource: 'boxes' }], run: () => ran('power') })
      api.action({ ...action, id: 'power-2', group: 'power', title: 'Slam', divider: true, access: () => [{ verb: 'update', resource: 'boxes' }, { verb: 'delete', resource: 'boxes' }], run: ran })
      api.action({ ...action, id: 'shell', group: 'console', icon: faTerminal, title: 'Peek inside', run: () => ran('shell') })
    })()
  },
  async play() {
    const open = await button('Open one')
    await userEvent.click(open)
    await userEvent.click(open)
    await expect(ran).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(async () => {
      await userEvent.click(open)
      await expect(ran).toHaveBeenCalledTimes(2)
    })
    await userEvent.click(await button('Break'))
    await waitFor(() => expect(screen.getByText('it is stuck')).toBeVisible())
    await expect(await button('Close')).toBeDisabled()
    allowedLater.value = true
    await waitFor(async () => expect(await button('Close')).toBeEnabled())
    await waitFor(async () => expect(await button('Destroy')).toHaveAttribute('title', 'You do not have permission for this'))
    await expect(await button('Destroy')).toBeDisabled()
    await userEvent.click(await button('Shut'))
    await expect(ran).toHaveBeenLastCalledWith('power')
    await userEvent.click(await button('More Shut actions'))
    await expect(await button(/^Slam ?No permission/)).toBeDisabled()
    await userEvent.click(await button('Console'))
    await userEvent.click(await button('Peek inside'))
    await expect(ran).toHaveBeenLastCalledWith('shell')
    for (const name of ['Hidden', 'Not served']) await expect(screen.queryByRole('button', { name })).toBeNull()
  },
}

/** A machine's own toolbar: one action through to the server. */
export const VirtualMachine: Story = {
  args: { kind: 'vm', namespace: 'virtual-machines', name: 'build-runner', panel: 'events' },
  async play() {
    await expect(await screen.findByRole('heading', { level: 1, name: 'Virtual Machine build-runner (virtual-machines)' })).toBeVisible()
    await waitFor(async () => expect(await button('Start')).toBeEnabled())
    await userEvent.click(await button('Start'))
    await waitFor(() => expect(calls('vm.start')).toMatchObject([{ namespace: 'virtual-machines', name: 'build-runner' }]))
  },
}

export const NotFound: Story = {
  args: { kind: 'vm', namespace: 'lab', name: 'gone', panel: undefined },
  async play() {
    await expect(await screen.findByText('There is no virtual machine gone')).toBeVisible()
    await expect(screen.getByText(/or be in another namespace than lab/)).toBeVisible()
  },
}

/** Deleted while someone looks at it. */
export const DeletedNow: Story = {
  args: { kind: 'node', name: 'heron', panel: 'events' },
  async play() {
    await expect(await screen.findByRole('link', { name: 'Events' })).toBeVisible()
    theCluster().delete({ apiVersion: 'v1', resource: 'nodes', name: 'heron' })
    await expect(await screen.findByText('It may have been deleted or renamed.')).toBeVisible()
  },
}

/** An instance someone started without a virtual machine is in the tree, but not manageable. */
export const OnlyAnInstance: Story = {
  args: { kind: 'vm', namespace: 'lab', name: 'bare', panel: undefined },
  parameters: { app: { objects: () => [...usualObjects(), vmi('bare', {}, 'lab')] } },
  async play() {
    await expect(await screen.findByText(/^Only a VirtualMachineInstance of that name exists in lab/)).toBeVisible()
  },
}

export const DiskOnItsWay: Story = {
  args: { kind: 'disk', namespace: 'lab', name: 'soon', panel: undefined },
  parameters: { app: { objects: () => [dataVolume('soon', {}, 'lab')] } },
  async play() {
    await expect(await screen.findByText(/^Only a DataVolume of that name exists/)).toBeVisible()
  },
}

export const NoPermission: Story = {
  parameters: { app: { denied: ['list nodes'] } },
  async play() {
    await expect(await screen.findByText('You may not see this node')).toBeVisible()
  },
}

let broken = true
export const CouldNotLoad: Story = {
  parameters: {
    app: {
      gateway: {
        'watch nodes': ({ emit, end }: { emit: (e: object) => void; end: (e: object) => void }) => (broken ? end({ code: 'InternalError', status: 500, message: 'etcd has no leader' }) : emit({ type: 'SYNC', items: [node('heron')] as KObject[] })),
      },
    },
  },
  args: { panel: 'events' },
  beforeEach: () => void (broken = true),
  async play() {
    await expect(await screen.findByText('Could not load this node')).toBeVisible()
    await expect(screen.getByText('etcd has no leader')).toBeVisible()
    broken = false
    await userEvent.click(await button('Try again'))
    await waitFor(() => expect(screen.queryByText('Could not load this node')).toBeNull())
  },
}

export const Loading: Story = {
  args: { panel: 'events' },
  parameters: { app: { gateway: { 'watch nodes': () => {}, 'watch events': () => {} } } },
  async play() {
    await expect(screen.getByRole('heading', { level: 1, name: "Node 'heron'" })).toBeVisible()
  },
}

/** A link into a plugin that is not there any more. */
export const UnknownKind: Story = {
  args: { kind: 'teapot', name: 'one', panel: undefined },
  async play() {
    await expect(screen.getByText(/Nothing here shows a “teapot”/)).toBeVisible()
    await expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Unknown page')
    await expect(document.title).toBe('one · kubevirt-webgui')
  },
}

export const NoPanels: Story = {
  args: { kind: 'box', name: undefined, panel: undefined },
  beforeEach: plugin(box),
  async play() {
    await expect(screen.getByText('There is nothing to show here.')).toBeVisible()
    await expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^USB Box$/)
  },
}

/** The panels are a strip, and the one on screen is in sight. */
export const Phone: Story = {
  globals: PHONE,
  args: { kind: 'vm', namespace: 'virtual-machines', name: 'build-runner', panel: 'events' },
  async play() {
    const current = await panels().findByRole('link', { name: 'Events' })
    await expect(current).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(current.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth + 1))
    await expect(current.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
  },
}

const long = 'a-very-long-machine-name-'.repeat(4)
export const LongName: Story = {
  args: { kind: 'node', name: long, panel: 'events' },
  parameters: { app: { objects: () => [node(long)] } },
}
