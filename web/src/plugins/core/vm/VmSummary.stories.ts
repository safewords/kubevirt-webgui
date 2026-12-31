import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import { NAMESPACE, samples, SCREENSHOT } from '@/test/fixtures/objects'
import { panel } from '@/test/story'
import VmSummary from './VmSummary.vue'

const meta = {
  title: 'Virtual machine/VmSummary',
  component: VmSummary as never,
  render: panel(VmSummary, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

export const Running: Story = {
  parameters: { app: { gateway: { 'metrics.vmi': ({ emit }: any) => emit({ type: 'history', samples: samples() }), 'vm.screenshot': () => ({ dataUrl: SCREENSHOT, takenAt: Date.now() }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/Debian GNU\/Linux 13/)).toBeVisible()
  },
}
