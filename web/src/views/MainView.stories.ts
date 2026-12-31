import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { discovery } from '@/test/fixtures/discovery'
import { PHONE } from '@/test/fixtures/shell'
import core from '@/plugins/core'
import { install } from '@/plugins/registry'
import { useCluster } from '@/stores/cluster'
import { useUi } from '@/stores/ui'
import MainView from './MainView.vue'

let broken = false
const meta = {
  title: 'Views/MainView',
  component: MainView,
  parameters: { layout: 'fullscreen' },
  beforeEach: () => void (broken = false),
} satisfies Meta<typeof MainView>
export default meta
type Story = StoryObj<typeof meta>

const heading = (name: string) => screen.findByRole('heading', { level: 1, name })
/** Answers until the story says that it is broken. */
const sometimes = {
  'cluster.discovery': () => {
    if (broken) throw { code: 'InternalError', status: 500, message: 'the API server is away' }
    return discovery
  },
}

export const Datacenter: Story = {
  async play() {
    await expect(await heading('Datacenter')).toBeVisible()
    await expect(document.title).toBe('Datacenter · Summary · kubevirt-webgui')
  },
}

/** From the tree to a node's page. */
export const FromTheTree: Story = {
  async play() {
    await userEvent.click(await screen.findByRole('treeitem', { name: 'heron' }))
    await expect(await heading("Node 'heron'")).toBeVisible()
    await waitFor(async () => expect(await heading("Node 'heron'")).toHaveFocus())
  },
}

export const Phone: Story = {
  globals: PHONE,
  async play() {
    await expect(await heading('Datacenter')).toBeVisible()
    await expect(screen.queryByRole('tree')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }))
    await userEvent.click(await screen.findByRole('treeitem', { name: 'kestrel' }))
    await expect(await heading("Node 'kestrel'")).toBeVisible()
    await waitFor(async () => expect(await heading("Node 'kestrel'")).toHaveFocus())
  },
}

export const WidthOfTheTree: Story = {
  async play() {
    ;(await screen.findByRole('separator', { name: 'Width of the resource tree' })).focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await expect(useUi().treeWidth).toBe(312)
    await expect(screen.getByRole('complementary').offsetWidth).toBe(312)
  },
}

/** Someone who just signed in waits on this heading, and is taken along when the page comes. */
export const Reading: Story = {
  parameters: { app: { cold: true, gateway: sometimes } },
  async play() {
    const wait = await heading('Reading the cluster')
    wait.tabIndex = -1
    wait.focus()
    install(core, 'builtin', () => true)
    await useCluster().load()
    await waitFor(async () => expect(await heading('Datacenter')).toHaveFocus())
  },
}

export const CouldNotRead: Story = {
  parameters: { app: { cold: true, gateway: sometimes } },
  async play() {
    install(core, 'builtin', () => true)
    broken = true
    await useCluster().load()
    await expect(await screen.findByText('Could not load the cluster')).toBeVisible()
    await expect(screen.getByText('the API server is away')).toBeVisible()
    await expect(screen.queryByText('Reading the cluster…')).toBeNull()
    broken = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await expect(await heading('Datacenter')).toBeVisible()
  },
}

/** Read before, and not this time: what is on screen stays. */
export const CouldNotReadAgain: Story = {
  parameters: { app: { gateway: sometimes } },
  async play() {
    await expect(await heading('Datacenter')).toBeVisible()
    broken = true
    await useCluster().load()
    await expect(await screen.findByText('Could not load the cluster again')).toBeVisible()
    await expect(await heading('Datacenter')).toBeVisible()
    broken = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText('Could not load the cluster again')).toBeNull())
  },
}
