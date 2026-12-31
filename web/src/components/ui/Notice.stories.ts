import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect } from 'storybook/test'
import Notice from './Notice.vue'

type Args = { kind?: 'error' | 'warning' | 'info' | 'loading' | 'empty'; title?: string; text?: string }
const meta = {
  title: 'UI/Notice',
  component: Notice,
  args: { text: 'Start it to open a console.', title: 'The VM is not running' },
  render: ({ text, ...args }) => () => h(Notice, args, () => text),
} satisfies Meta<Args>
export default meta
type Story = StoryObj<Args>

export const Info: Story = { play: ({ canvas }) => expect(canvas.queryByRole('alert')).toBeNull() }
export const Warning: Story = { args: { kind: 'warning', title: 'plover is in maintenance', text: 'No machine is placed on it until it is uncordoned.' } }
/** Said at once by a screen reader, wherever it is on the page. */
export const Failed: Story = {
  args: { kind: 'error', title: 'Not saved', text: 'The name is taken.' },
  play: ({ canvas }) => expect(canvas.getByRole('alert')).toHaveTextContent('Not saved'),
}
export const Loading: Story = { args: { kind: 'loading', title: undefined, text: 'Loading the disks…' } }
export const Empty: Story = { args: { kind: 'empty', title: 'No snapshots yet', text: 'Take one before a change you may want to undo.' } }
export const LongText: Story = {
  args: { kind: 'error', title: `Could not remove ${'a-very-long-machine-name-'.repeat(4)}`, text: 'virtualmachines.kubevirt.io"a-very-long-name-without-a-single-space-in-it-to-break-the-line-at"isforbidden' },
  globals: { viewport: { value: 'phone320' } },
}
