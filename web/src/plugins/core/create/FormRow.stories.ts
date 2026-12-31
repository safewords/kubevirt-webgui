import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, within } from 'storybook/test'
import FormRow from './FormRow.vue'

const meta = {
  title: 'Create/FormRow',
  component: FormRow,
  args: { label: 'Name' },
  render: (args) => ({
    components: { FormRow },
    setup: () => ({ args }),
    template: `<FormRow v-slot="field" v-bind="args"><label v-if="args.group" class="flex min-h-6 items-center gap-2"><input type="checkbox" /> Start it</label><input v-else v-bind="field" class="input" /></FormRow>`,
  }),
} satisfies Meta<typeof FormRow>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  play: async ({ canvasElement }) => expect(within(canvasElement).getByLabelText('Name')).not.toHaveAccessibleDescription(),
}
/** The hint is read out with the control. */
export const WithAHint: Story = {
  args: { hint: 'Lowercase letters, digits and dashes.' },
  play: async ({ canvasElement }) => expect(within(canvasElement).getByLabelText('Name')).toHaveAccessibleDescription('Lowercase letters, digits and dashes.'),
}
/** An error takes the hint's place. */
export const WithAnError: Story = {
  args: { required: true, hint: 'Lowercase letters.', error: 'A name is required' },
  async play({ canvasElement }) {
    const input = within(canvasElement).getByLabelText(/^Name/)
    await expect(input).toHaveAccessibleDescription('A name is required')
    await expect(input).toBeInvalid()
  },
}
export const Wide: Story = { args: { wide: true } }
/** Controls with labels of their own: the row names them together. */
export const Group: Story = {
  args: { label: 'After creating', group: true, error: 'Choose one' },
  play: async ({ canvasElement }) => expect(within(canvasElement).getByRole('group', { name: 'After creating' })).toHaveAccessibleDescription('Choose one'),
}
export const GroupWithoutANote: Story = { args: { label: 'After creating', group: true } }
export const LongText: Story = { args: { label: 'A label that goes on for longer than the column it is in', error: 'a-very-long-word-'.repeat(12).replace(/-/g, ' ') } }
