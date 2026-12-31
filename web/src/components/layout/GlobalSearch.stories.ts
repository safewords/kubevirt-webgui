import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { faServer } from '@fortawesome/free-solid-svg-icons'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { registry } from '@/plugins/registry'
import { stoppedVm, usualObjects } from '@/test/fixtures/objects'
import { PHONE, wentTo, withAddress } from '@/test/fixtures/shell'
import { theCluster } from '@/test/gateway'
import GlobalSearch from './GlobalSearch.vue'

const many = Array.from({ length: 15 }, (_, i) => `worker-${i + 1}`)
const meta = {
  title: 'Layout/GlobalSearch',
  component: GlobalSearch,
  render: withAddress(GlobalSearch),
} satisfies Meta<typeof GlobalSearch>
export default meta
type Story = StoryObj<typeof meta>

const field = () => screen.getByRole('combobox', { name: /^Search/ })
const found = () => screen.queryAllByRole('option').map((o) => o.textContent?.replace(/\s+/g, ' ').trim())
const says = () => within(screen.getByRole('search')).getByRole('status')
const active = () => screen.getByRole('option', { selected: true })

/** Type, walk with the arrow keys, Enter. */
export const Keyboard: Story = {
  async play() {
    await userEvent.type(field(), 'WEB')
    await waitFor(() => expect(found()).toEqual(['web-1vm · virtual-machines', 'web-1-rootdisk · virtual-machines']))
    await expect(field()).toHaveAttribute('aria-expanded', 'true')
    await expect(field()).toHaveAttribute('aria-activedescendant', active().id)
    await expect(says()).toHaveTextContent('2 found')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    await expect(active()).toHaveTextContent('web-1-root')
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}')
    await wentTo('/n/vm/virtual-machines/web-1')
    await expect(field()).toHaveValue('')
    await expect(field()).toHaveAttribute('aria-expanded', 'false')
    // With nothing typed the keys are the field's own.
    await userEvent.keyboard('{Enter}{ArrowDown}')
    await wentTo('/n/vm/virtual-machines/web-1')
  },
}

export const Mouse: Story = {
  async play() {
    await userEvent.type(field(), 'heron')
    await userEvent.click(await screen.findByRole('option', { name: /heron/ }))
    await wentTo('/c/node/heron')
  },
}

/** By tag and by namespace too. */
export const ByTag: Story = {
  async play() {
    await userEvent.type(field(), 'production')
    await waitFor(() => expect(found()).toEqual(['databasevm · virtual-machines', 'web-1vm · virtual-machines']))
  },
}

export const NothingFound: Story = {
  async play() {
    await userEvent.type(field(), 'teapot')
    await expect(says()).toHaveTextContent('Nothing here is called “teapot”.')
    await userEvent.keyboard('{Enter}{Escape}')
    await expect(field()).toHaveValue('')
  },
}

/** It says that there are more than it shows. */
export const Many: Story = {
  parameters: { app: { objects: () => [...usualObjects(), ...many.map((name) => stoppedVm(name))] } },
  async play() {
    await userEvent.type(field(), 'worker')
    await waitFor(() => expect(found()).toHaveLength(12))
    await expect(says()).toHaveTextContent('3 more. Type more of the name to find them.')
    await userEvent.keyboard('{ArrowDown>11/}')
    await waitFor(() => expect(active()).toBeVisible())
    // The one it was on goes: the last one there is the one now.
    for (const name of many.slice(3)) theCluster().delete({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: 'virtual-machines', name })
    await waitFor(() => expect(found()).toHaveLength(3))
    await userEvent.keyboard('{Enter}')
    await wentTo('/n/vm/virtual-machines/worker-3')
  },
}

/** Leaving the field closes the list at once, and coming back opens it. */
export const LeftAndBack: Story = {
  async play() {
    await userEvent.type(field(), 'web')
    await waitFor(() => expect(found()).toHaveLength(2))
    await userEvent.tab()
    await expect(found()).toEqual([])
    await userEvent.click(field())
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect(found()).toHaveLength(2)
  },
}

/** Without the built-in Type View it reads the first one there is, here a plugin's. */
export const AnotherView: Story = {
  async play() {
    registry.treeViews = [{ id: 'racks', title: 'Racks', plugin: 'racks', build: () => [{ key: 'rack/1', label: 'web rack', icon: faServer, to: { kind: 'node', name: 'heron' } }] }]
    await userEvent.type(field(), 'web')
    await waitFor(() => expect(found()).toEqual(['web racknode']))
  },
}

export const Cold: Story = {
  parameters: { app: { cold: true } },
  async play() {
    await userEvent.type(field(), 'web')
    await expect(says()).toHaveTextContent('Nothing here is called “web”.')
  },
}

export const LongNamesOnAPhone: Story = {
  globals: PHONE,
  parameters: { app: { objects: () => [stoppedVm('a-very-long-machine-name-'.repeat(4))] } },
  async play() {
    await userEvent.type(field(), 'very')
    await waitFor(() => expect(found()).toHaveLength(1))
  },
}
