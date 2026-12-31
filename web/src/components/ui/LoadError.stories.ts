import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, ref } from 'vue'
import { expect, fn, userEvent } from 'storybook/test'
import LoadError from './LoadError.vue'

const retry = fn().mockName('retry')
const meta = {
  title: 'UI/LoadError',
  component: LoadError,
  args: { what: 'the nodes', error: { message: 'no answer from the server after 60s', status: 0 } },
  render: (args) => ({
    setup() {
      const failed = ref(true)
      const again = () => {
        retry()
        failed.value = false
      }
      return () => h('main', [h('h1', 'Nodes'), failed.value ? h(LoadError, { ...args, onRetry: again }) : h('p', 'heron, kestrel, plover')])
    },
  }),
  beforeEach: () => void retry.mockClear(),
} satisfies Meta<typeof LoadError>
export default meta
type Story = StoryObj<typeof meta>

/** Trying again takes the message away, and the button with it: the heading has the focus then. */
export const Failed: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole('alert')).toHaveTextContent('Could not load the nodes')
    await expect(canvas.getByText('no answer from the server after 60s')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(retry).toHaveBeenCalledOnce()
    await expect(canvas.getByText('heron, kestrel, plover')).toBeVisible()
    await expect(canvas.getByRole('heading', { name: 'Nodes' })).toHaveFocus()
  },
}
export const NotAllowed: Story = {
  args: { error: { message: 'nodes is forbidden: User "ada" cannot list resource "nodes" in API group "" at the cluster scope', status: 403 } },
  play: ({ canvas }) => expect(canvas.getByRole('alert')).toHaveTextContent('You may not see the nodes'),
}
export const OnlyText: Story = {
  args: { error: 'the connection to the server was lost' },
  play: ({ canvas }) => expect(canvas.getByText('the connection to the server was lost')).toBeVisible(),
}
