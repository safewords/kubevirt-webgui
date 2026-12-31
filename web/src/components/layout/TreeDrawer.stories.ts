import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fireEvent, expect, screen, userEvent, waitFor } from 'storybook/test'
import { closed, dialog } from '@/test/story'
import { PHONE } from '@/test/fixtures/shell'
import { realUser } from '../../../.storybook/kit/user.js'
import TreeDrawer from './TreeDrawer.vue'

const meta = {
  title: 'Layout/TreeDrawer',
  component: TreeDrawer,
  render: dialog(TreeDrawer),
  globals: PHONE,
} satisfies Meta<typeof TreeDrawer>
export default meta
type Story = StoryObj<typeof meta>

const drawer = () => screen.findByRole('dialog', { name: 'Resources' })
const gone = async () => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await expect(closed).toHaveBeenCalled()
}

/** Choosing something closes it. Escape does too, and gives the focus back. */
export const Open: Story = {
  async play() {
    const user = await realUser()
    await expect(await drawer()).toBeVisible()
    await user.keyboard('{Escape}')
    await gone()
    await waitFor(() => expect(document.getElementById('opener')).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Open the dialog' }))
    await userEvent.click(await screen.findByRole('treeitem', { name: /^web-1/ }))
    await gone()
  },
}

export const CloseButton: Story = {
  async play() {
    await drawer()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await gone()
  },
}

export const BesideIt: Story = {
  async play() {
    await fireEvent.mouseDown(await drawer())
    await gone()
  },
}

/** The phone is turned, or the window made wider: the tree has its own place then. */
export const RoomAgain: Story = {
  async play() {
    await drawer()
    if (!(globalThis as { __vitest_browser__?: boolean }).__vitest_browser__) return
    const { page } = await import('vitest/browser')
    const [width, height] = [window.innerWidth, window.innerHeight]
    await page.viewport(1024, 700)
    await gone()
    await page.viewport(width, height)
  },
}

export const StaysOpen: Story = {
  async play() {
    await expect(await screen.findByRole('treeitem', { name: 'Datacenter' })).toBeVisible()
  },
}
