import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { registry, install } from '@/plugins/registry'
import { namespace, node, stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { PHONE, wentTo, withAddress } from '@/test/fixtures/shell'
import { theCluster } from '@/test/gateway'
import { useUi } from '@/stores/ui'
import ResourceTree from './ResourceTree.vue'

const machines = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: 'virtual-machines' }
const item = (name: string | RegExp) => screen.findByRole('treeitem', { name })
const has = (el: HTMLElement) => waitFor(() => expect(el).toHaveFocus())

const meta = {
  title: 'Layout/ResourceTree',
  component: ResourceTree,
  parameters: { layout: 'fullscreen' },
  render: withAddress(ResourceTree, 'div'),
} satisfies Meta<typeof ResourceTree>
export default meta
type Story = StoryObj<typeof meta>

/** The page on screen is marked, and a click leads to another. */
export const ServerView: Story = {
  parameters: { route: '/c/node/heron' },
  async play() {
    await waitFor(async () => expect(await item('heron')).toHaveAttribute('aria-current', 'page'))
    const web = await item(/^web-1 ?, running ?, ?virtual-machines$/)
    await userEvent.click(within(web).getByText('web-1'))
    await wentTo('/n/vm/virtual-machines/web-1')
    await expect(web).toHaveAttribute('aria-current', 'page')
    await expect(await item('heron')).not.toHaveAttribute('aria-current')
  },
}

/** One tab stop. The arrow keys walk, open and close; Enter goes there. */
export const ByKeyboard: Story = {
  async play() {
    const datacenter = await item('Datacenter')
    await item(/^web-1/)
    screen.getByRole('combobox').focus()
    await userEvent.tab()
    await has(datacenter)
    await userEvent.keyboard('{ArrowUp}')
    await has(datacenter)
    await userEvent.keyboard('{ArrowDown}')
    const heron = await item('heron')
    await has(heron)
    await userEvent.keyboard('{ArrowRight}')
    await has(await item(/^web-1/))
    await userEvent.keyboard('{ArrowRight}')
    await has(await item(/^web-1/))
    await userEvent.keyboard('{ArrowLeft}')
    await has(heron)
    await userEvent.keyboard('{ArrowLeft}')
    await expect(heron).toHaveAttribute('aria-expanded', 'false')
    await expect(screen.queryByRole('treeitem', { name: /^web-1/ })).toBeNull()
    await userEvent.keyboard('{ArrowRight}')
    await expect(heron).toHaveAttribute('aria-expanded', 'true')
    await has(heron)
    await userEvent.keyboard('{End}')
    await has(await item(/^gpu-trial/))
    await userEvent.keyboard('{Home}{ArrowLeft}{ArrowLeft}{ArrowRight}')
    await has(datacenter)
    await userEvent.keyboard('{End}{Enter}')
    await wentTo('/n/vm/lab/gpu-trial')
    // A shortcut of the browser is not for the tree, nor is a key it does not know.
    await userEvent.keyboard('{Control>}{Home}{/Control}{F2}')
    await has(await item(/^gpu-trial/))
  },
}

/** Letters go to what starts with them. The same one again: to the next. */
export const FirstLetters: Story = {
  async play() {
    const datacenter = await item('Datacenter')
    await item(/^windows-lab/)
    datacenter.focus()
    await userEvent.keyboard('w')
    await has(await item(/^web-1/))
    await userEvent.keyboard('w')
    await has(await item(/^windows-lab/))
    await userEvent.keyboard('w')
    await has(await item(/^web-1/))
    await new Promise((resolve) => setTimeout(resolve, 750))
    await userEvent.keyboard('wi')
    await has(await item(/^windows-lab/))
    await userEvent.keyboard('?')
    await has(await item(/^windows-lab/))
  },
}

/** What has the focus is deleted, or its branch is folded: the one above takes over. */
export const WhatHadTheFocusGoes: Story = {
  async play() {
    const runner = await item(/^build-runner/)
    runner.focus()
    theCluster().delete({ ...machines, name: 'build-runner' })
    const group = await item(/^Not running/)
    await has(group)
    await userEvent.keyboard('{End}')
    await has(await item(/^gpu-trial/))
    await userEvent.click(group.querySelector('[data-toggle]')!)
    await has(group)
    // Something else changing takes the focus from no one.
    theCluster().create(machines, stoppedVm('new'))
    await userEvent.keyboard('{Enter}')
    await item(/^new/)
    await has(group)
  },
}

/** Clicks: on a heading without a page, on an arrow, and twice on a node. */
export const ByMouse: Story = {
  async play() {
    const group = await item(/^Not running/)
    const click = (el: HTMLElement, times = 1) => userEvent[times === 2 ? 'dblClick' : 'click'](el)
    await click(group)
    await expect(group).toHaveAttribute('aria-expanded', 'false')
    await click(group, 2)
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    const heron = await item('heron')
    await userEvent.click(heron.querySelector('[data-toggle]')!)
    await expect(heron).toHaveAttribute('aria-expanded', 'false')
    await click(heron, 2)
    await expect(heron).toHaveAttribute('aria-expanded', 'true')
    await wentTo('/c/node/heron')
  },
}

export const OtherViews: Story = {
  async play() {
    const select = await screen.findByRole('combobox', { name: 'Tree view' })
    await expect(select).toHaveValue('server')
    for (const [view, name] of [['Namespace View', /^Disks ?, ?2$/], ['Type View', /^Virtual Machines ?, ?5$/], ['Tag View', /^No tags ?, ?3$/]] as const) {
      await userEvent.selectOptions(select, view)
      await expect(await screen.findByRole('tree', { name: view })).toBeVisible()
      await expect((await screen.findAllByRole('treeitem', { name }))[0]).toBeVisible()
    }
    await expect(useUi().treeView).toBe('tag')
  },
}

/** Every state a machine or node can be in, said and shown. */
export const States: Story = {
  render: withAddress(ResourceTree, 'div'),
  async beforeEach() {
    const badges = ['running', 'paused', 'stopped', 'error', 'migrating', 'warning', 'pending'] as const
    install({ id: 'states', name: 'States', setup: (api) => api.treeView({ id: 'server', title: 'Server View', order: 1, build: () => badges.map((badge) => ({ key: badge, label: `is-${badge}`, icon: registry.kinds.vm.icon, badge, to: { kind: 'vm', namespace: 'lab', name: badge } })) }) }, 'builtin', () => true)
  },
  async play() {
    await expect(screen.getAllByRole('treeitem').map((el) => el.textContent)).toEqual(['is-running, running', 'is-paused, paused', 'is-stopped, stopped', 'is-error, has a problem', 'is-migrating, migrating', 'is-warning, needs attention', 'is-pending, in progress'])
  },
}

/** A plugin's view sets itself up once, and again when the plugin comes back. */
export const OfAPlugin: Story = {
  async play() {
    const { syncPlugins } = await import('@/plugins/registry')
    let served = true
    let setups = 0
    install({ id: 'racks', name: 'Racks', requires: ['racks'], setup: (api) => api.treeView({ id: 'racks', title: 'Rack View', setup: () => setups++, build: () => [{ key: 'rack', label: 'An empty rack', icon: registry.kinds.node.icon }] }) }, 'external', () => served)
    const select = await screen.findByRole('combobox', { name: 'Tree view' })
    await waitFor(() => userEvent.selectOptions(select, 'Rack View'))
    // Nothing in it, and no page: a click does nothing.
    await userEvent.click(await item('An empty rack'))
    await userEvent.selectOptions(select, 'Tag View')
    await userEvent.selectOptions(select, 'Rack View')
    await expect(setups).toBe(1)
    served = false
    syncPlugins(() => served)
    await waitFor(() => expect(select).toHaveValue('server'))
    served = true
    syncPlugins(() => served)
    await item('An empty rack')
    await expect(setups).toBe(2)
  },
}

/** Nothing installed yet: the first moment after signing in. */
export const Cold: Story = {
  parameters: { app: { cold: true } },
  async play() {
    await expect(screen.queryByRole('tree')).toBeNull()
  },
}

export const Empty: Story = {
  parameters: { app: { objects: () => [] } },
  async play() {
    await expect(await item('Datacenter')).not.toHaveAttribute('aria-expanded')
  },
}

/** Who may see only their own namespace still has a tree. */
export const LittlePermission: Story = {
  parameters: { app: { denied: ['list nodes', 'list namespaces'], gateway: { 'watch datavolumes': ({ end }: any) => end({ code: 'Forbidden', status: 403, message: 'no' }) } } },
  async play() {
    await expect(await item(/^web-1/)).toBeVisible()
  },
}

const long = 'a-very-long-name-for-something-in-the-'.repeat(3)
export const LongNames: Story = {
  globals: PHONE,
  parameters: { app: { objects: () => [...usualObjects(), node(`${long}rack`), namespace(`${long}team`), stoppedVm(`${long}test`)] } },
  async play() {
    await expect(await item(new RegExp(`${long}test`))).toBeVisible()
  },
}
