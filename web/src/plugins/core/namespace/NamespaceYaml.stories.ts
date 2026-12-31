import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import { NAMESPACE } from '@/test/fixtures/objects'
import { registry } from '@/plugins/registry'
import { panel } from '@/test/story'

// The panel is a few lines in index.ts, so it is shown the way the app finds it.
const NamespaceYaml = { props: ['ctx'], template: '<component :is="yaml" :ctx="ctx" />', setup: () => ({ yaml: registry.panels.find((p) => p.kind === 'namespace' && p.id === 'yaml')!.component }) }

const meta = {
  title: 'Namespace/NamespaceYaml',
  component: NamespaceYaml as never,
  render: panel(NamespaceYaml, { kind: 'namespace', name: NAMESPACE }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText(/kubernetes.io\/metadata.name/)).toBeVisible()
  },
}
