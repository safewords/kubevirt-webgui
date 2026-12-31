import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { faFolder, faServer } from '@fortawesome/free-solid-svg-icons'
import { expect, fn, screen, userEvent } from 'storybook/test'
import { h } from 'vue'
import TreeItem from './TreeItem.vue'

const onActivate = fn()
const onToggle = fn()
const meta = {
  title: 'Layout/TreeItem',
  component: TreeItem,
  args: { node: { key: 'node/heron', label: 'heron', icon: faServer, badge: 'warning', hint: 'maintenance', to: { kind: 'node', name: 'heron' } }, depth: 1, place: [1, 3], open: false, selected: false },
  // An item is one only in a tree, and only the tree says where Tab stops.
  render: (args) => () => h('main', h('div', { role: 'tree', 'aria-label': 'Server View', class: 'w-72 bg-surface-1' }, h(TreeItem, { ...args, tabindex: 0, onActivate, onToggle }))),
  beforeEach: () => {
    onActivate.mockClear()
    onToggle.mockClear()
  },
} satisfies Meta<typeof TreeItem>
export default meta
type Story = StoryObj<typeof meta>

const item = () => screen.getByRole('treeitem')

export const Node: Story = {
  async play() {
    await expect(item()).toHaveAttribute('aria-expanded', 'false')
    await expect(item()).toHaveAttribute('aria-setsize', '3')
    await userEvent.dblClick(item())
    await expect(onActivate).toHaveBeenCalledTimes(2)
    await expect(onToggle).toHaveBeenCalledOnce()
    await userEvent.dblClick(item().querySelector('[data-toggle]')!)
    await expect(onToggle).toHaveBeenCalledTimes(3)
  },
}

export const OnScreen: Story = {
  args: { selected: true, open: true },
  async play() {
    await expect(item()).toHaveAttribute('aria-current', 'page')
  },
}

/** Nothing below it: a double-click only goes there. */
export const Leaf: Story = {
  args: { open: undefined },
  async play() {
    await expect(item()).not.toHaveAttribute('aria-expanded')
    await userEvent.dblClick(item())
    await expect(onToggle).not.toHaveBeenCalled()
  },
}

/** Without a page of its own: a double-click opens it, and does not close it again. */
export const Heading: Story = {
  args: { node: { key: 'group', label: 'Not running', icon: faFolder, hint: '2' } },
  async play() {
    await userEvent.dblClick(item())
    await expect(onActivate).toHaveBeenCalledOnce()
    await expect(onToggle).not.toHaveBeenCalled()
  },
}

export const LongName: Story = {
  args: { node: { key: 'long', label: 'a-very-long-name-'.repeat(8), icon: faServer, hint: 'a-very-long-namespace-'.repeat(4), badge: 'running' }, depth: 4 },
}
