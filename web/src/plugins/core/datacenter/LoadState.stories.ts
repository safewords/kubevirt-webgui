import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { markRaw, ref } from 'vue'
import { expect, fn } from 'storybook/test'
import { press } from '@/test/fixtures/datacenter'
import type { Collection } from './helpers'
import LoadState from './LoadState.vue'

const retry = fn()
const collection = (state: Partial<Collection> = {}): Collection =>
  markRaw({ items: ref([]), loading: ref(false), denied: ref(false), error: ref(null), missing: ref(false), retry, ...state })

const meta = {
  title: 'Datacenter/LoadState',
  component: LoadState,
  args: { what: 'the storage classes', from: collection() },
} satisfies Meta<typeof LoadState>
export default meta
type Story = StoryObj<typeof meta>

/** All is well, and there is nothing to say. */
export const Default: Story = {
  async play({ canvasElement }) {
    await expect(canvasElement).toHaveTextContent('')
  },
}
export const Denied: Story = {
  args: { from: collection({ denied: ref(true) }) },
  async play({ canvas }) {
    await expect(canvas.getByText('You may not see the storage classes')).toBeVisible()
  },
}
export const Failed: Story = {
  args: { from: collection({ error: ref({ code: 'Timeout', status: 504, message: 'the API server did not answer' }) }) },
  async play({ canvas }) {
    await expect(canvas.getByText('Could not load the storage classes')).toBeVisible()
    await press('Try again')
    await expect(retry).toHaveBeenCalledOnce()
  },
}
