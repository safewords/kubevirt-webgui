import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import MainView from './MainView.vue'

const meta = { title: 'Views/MainView', component: MainView, parameters: { layout: 'fullscreen' } } satisfies Meta<typeof MainView>
export default meta
type Story = StoryObj<typeof meta>

export const Datacenter: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByRole('heading', { level: 1, name: 'Datacenter' })).toBeVisible()
  },
}
