import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect, within } from 'storybook/test'
import { condition, HOUR, node } from '@/test/fixtures/objects'
import type { Condition } from '@/api/types'
import ConditionsTable from './ConditionsTable.vue'

const meta = {
  title: 'Common/ConditionsTable',
  component: ConditionsTable,
  args: { conditions: node('heron').status.conditions, goodWhenFalse: ['MemoryPressure', 'DiskPressure', 'PIDPressure'] },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'heron'), h(ConditionsTable, args)]),
} satisfies Meta<typeof ConditionsTable>
export default meta
type Story = StoryObj<typeof meta>

const row = (canvas: ReturnType<typeof within>, name: string) => canvas.getByText(name).closest('tr')!

/** For some of a node's conditions "False" is the good news, and no icon or colour says otherwise. */
export const Healthy: Story = {
  async play({ canvas }) {
    await expect(row(canvas, 'Ready')).toHaveTextContent('True (good)')
    await expect(row(canvas, 'MemoryPressure')).toHaveTextContent('False (good)')
    await expect(row(canvas, 'MemoryPressure')).toHaveTextContent('2d ago')
    await expect(canvas.getByRole('region', { name: 'Conditions' })).toBeVisible()
  },
}

export const InTrouble: Story = {
  args: {
    conditions: [
      condition('MemoryPressure', 'True', 'KubeletHasInsufficientMemory', 'kubelet has insufficient memory available', HOUR),
      condition('Ready', 'False', 'KubeletNotReady', 'container runtime network not ready: NetworkReady=false reason:NetworkPluginNotReady message: the network plugin has not been initialised yet'),
      condition('DiskPressure', 'Unknown', 'NodeStatusUnknown', 'Kubelet stopped posting node status.'),
    ],
  },
  async play({ canvas }) {
    await expect(row(canvas, 'MemoryPressure')).toHaveTextContent('True (needs attention)')
    await expect(row(canvas, 'Ready')).toHaveTextContent('False (needs attention)')
    await expect(row(canvas, 'DiskPressure')).not.toHaveTextContent('good')
    await expect(row(canvas, 'DiskPressure')).not.toHaveTextContent('attention')
  },
}

/** Some controllers leave out the time and the message. */
export const Sparse: Story = {
  args: { conditions: [{ type: 'Bound', status: 'True' } as Condition], goodWhenFalse: undefined },
  play: ({ canvas }) => expect(row(canvas, 'Bound')).toHaveTextContent('—'),
}
export const Empty: Story = { args: { conditions: undefined }, play: ({ canvas }) => expect(canvas.getByText('No conditions reported')).toBeVisible() }

/** The message can be read in full without a mouse to hover with. */
export const Phone: Story = {
  args: { conditions: [condition('Ready', 'False', 'KubeletNotReady', 'container runtime network not ready: NetworkReady=false reason:NetworkPluginNotReady')] },
  globals: { viewport: { value: 'phone320' } },
  async play({ canvas }) {
    const message = canvas.getByText(/^container runtime/)
    await expect(message.scrollWidth).toBeLessThanOrEqual(message.clientWidth)
    await expect(message.clientWidth).toBeGreaterThan(150)
  },
}
