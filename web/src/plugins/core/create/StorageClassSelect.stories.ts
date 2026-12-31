import { ref } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { never } from '@/test/gateway'
import { storageProfile } from '@/test/fixtures/disks'
import { storageClass, usualObjects } from '@/test/fixtures/objects'
import StorageClassSelect from './StorageClassSelect.vue'

const meta = {
  title: 'Create/StorageClassSelect',
  component: StorageClassSelect,
  args: { modelValue: null },
  parameters: { app: { objects: () => [...usualObjects(), storageProfile('fast', [{ accessModes: ['ReadWriteMany'], volumeMode: 'Block' }])] } },
  render: (args) => ({
    components: { StorageClassSelect },
    setup: () => ({ value: ref(args.modelValue) }),
    template: `<label for="sc">Storage</label><StorageClassSelect id="sc" v-model="value" />`,
  }),
} satisfies Meta<typeof StorageClassSelect>
export default meta
type Story = StoryObj<typeof meta>
const field = () => screen.getByLabelText<HTMLSelectElement>('Storage')

/** The cluster's default is chosen, so that the choice is visible. */
export const Default: Story = {
  async play() {
    await waitFor(() => expect(field()).toHaveValue('fast'))
    await waitFor(() => expect(field()).toHaveAccessibleDescription(/Block · ReadWriteMany \(live-migratable\)/))
    await userEvent.selectOptions(field(), 'archive')
    await expect(field()).not.toHaveAccessibleDescription()
  },
}
export const AlreadyChosen: Story = {
  args: { modelValue: 'archive' },
  async play() {
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))
    await expect(field()).toHaveValue('archive')
  },
}
export const NoDefault: Story = {
  parameters: { app: { objects: () => [storageClass('archive')] } },
  async play() {
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2))
    await expect(field().selectedOptions[0]).toHaveTextContent(/^cluster default$/)
  },
}
export const Loading: Story = { parameters: { app: { gateway: { 'watch storageclasses': never } } } }
export const NoPermission: Story = {
  parameters: { app: { denied: ['list storageclasses'] } },
  play: async () => expect(field()).toHaveTextContent('cluster default'),
}
