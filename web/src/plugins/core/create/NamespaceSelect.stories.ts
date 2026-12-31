import { ref } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { namespace } from '@/test/fixtures/objects'
import NamespaceSelect from './NamespaceSelect.vue'

const meta = {
  title: 'Create/NamespaceSelect',
  component: NamespaceSelect,
  args: { modelValue: 'lab' },
  render: (args) => ({
    components: { NamespaceSelect },
    setup: () => ({ value: ref(args.modelValue) }),
    template: `<label for="ns">Namespace</label><NamespaceSelect id="ns" v-model="value" /><output class="block break-all" data-testid="value">{{ value }}</output>`,
  }),
} satisfies Meta<typeof NamespaceSelect>
export default meta
type Story = StoryObj<typeof meta>

const field = () => screen.getByLabelText<HTMLInputElement>('Namespace')
const NEW = 'New namespace…'

export const Default: Story = {
  async play() {
    await userEvent.selectOptions(field(), 'default')
    await expect(screen.getByTestId('value')).toHaveTextContent('default')
  },
}
/** Typing a name, and going back to the list: what was typed does not stay behind in it. */
export const NewNamespace: Story = {
  async play() {
    await userEvent.selectOptions(field(), NEW)
    await waitFor(() => expect(field()).toHaveFocus())
    await userEvent.type(field(), 'Green house')
    await expect(field()).toBeInvalid()
    await expect(field()).toHaveAccessibleDescription(/Lowercase letters/)
    await userEvent.click(screen.getByRole('button', { name: 'Choose an existing namespace' }))
    await waitFor(() => expect(field()).toHaveFocus())
    await expect(field()).toHaveValue('lab')
    await expect(screen.queryByRole('option', { name: 'Green house' })).toBeNull()
    await userEvent.selectOptions(field(), NEW)
    await userEvent.type(field(), 'greenhouse')
    await expect(field()).toHaveAccessibleDescription('“greenhouse” does not exist yet; it will be created.')
  },
}
export const NotThereYet: Story = { args: { modelValue: 'greenhouse' } }
export const NoPermission: Story = {
  args: { modelValue: 'greenhouse' },
  parameters: { app: { denied: ['create namespaces'] } },
  play: async () => waitFor(() => expect(field()).toHaveAccessibleDescription(/you may not create namespaces/)),
}
export const NothingChosen: Story = {
  args: { modelValue: '' },
  play: async () => expect(screen.getByRole('option', { name: 'Choose a namespace' })).toBeDisabled(),
}
export const NoNamespaces: Story = {
  args: { modelValue: '' },
  parameters: { app: { objects: () => [] } },
  play: async () => expect(screen.getByRole('option', { name: 'no namespaces' })).toBeDisabled(),
}
export const LongName: Story = { args: { modelValue: 'a'.repeat(63) }, parameters: { app: { objects: () => [namespace('a'.repeat(63))] } } }
