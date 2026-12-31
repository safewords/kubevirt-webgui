import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, ref } from 'vue'
import { expect, userEvent } from 'storybook/test'
import Field from './Field.vue'

type Args = { label: string; hint?: string | null; error?: string | null; required?: boolean; control?: 'input' | 'select' | 'textarea' }

const meta = {
  title: 'UI/Field',
  component: Field,
  args: { label: 'Name', hint: 'Lower case letters, digits and dashes.' },
  argTypes: { control: { control: 'inline-radio', options: ['input', 'select', 'textarea'] } },
  render: ({ control = 'input', ...args }) => () => h(Field, args, { default: (field: object) => h(control, { ...field, class: 'input' }, control === 'select' ? [h('option', 'fast'), h('option', 'archive')] : undefined) }),
} satisfies Meta<Args>
export default meta
type Story = StoryObj<Args>

/** The label names the control, and the hint is read with it. */
export const WithAHint: Story = {
  async play({ canvas }) {
    await userEvent.click(canvas.getByText('Name'))
    const input = canvas.getByLabelText('Name')
    await expect(input).toHaveFocus()
    await expect(input).toHaveAccessibleDescription('Lower case letters, digits and dashes.')
    await expect(input).not.toHaveAttribute('aria-invalid')
  },
}

/** The error takes the place of the hint, and goes as soon as it is put right. */
export const WithAnError: Story = {
  render: () => ({
    setup() {
      const name = ref('Web 1')
      return () => h(Field, { label: 'Name', hint: 'Lower case letters, digits and dashes.', error: /[^a-z0-9-]/.test(name.value) ? 'Use lower case letters, digits and dashes.' : null }, { default: (field: object) => h('input', { ...field, class: 'input', value: name.value, onInput: (e: Event) => (name.value = (e.target as HTMLInputElement).value) }) })
    },
  }),
  async play({ canvas }) {
    const input = canvas.getByLabelText('Name')
    await expect(input).toBeInvalid()
    await expect(input).toHaveAccessibleDescription('Use lower case letters, digits and dashes.')
    await userEvent.clear(input)
    await userEvent.type(input, 'web-1')
    await expect(input).toBeValid()
    await expect(input).toHaveAccessibleDescription('Lower case letters, digits and dashes.')
  },
}

export const Required: Story = {
  args: { required: true, hint: undefined },
  play: ({ canvas }) => expect(canvas.getByLabelText(/^Name/)).toBeRequired(),
}

export const Select: Story = { args: { label: 'Storage class', hint: null, control: 'select' } }
export const Text: Story = { args: { label: 'Notes', hint: null, control: 'textarea' } }
export const LongText: Story = {
  args: { label: 'The name of the network attachment definition the bridge belongs to', error: `"${'a-very-long-machine-name-'.repeat(5)}" is taken in this namespace. Choose another name.` },
  globals: { viewport: { value: 'phone320' } },
}
