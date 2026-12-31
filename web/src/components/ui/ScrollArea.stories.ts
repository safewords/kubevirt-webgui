import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { expect, waitFor } from 'storybook/test'
import { realUser } from '../../../.storybook/kit/user.js'
import ScrollArea from './ScrollArea.vue'

const table = (rows: number, columns: number) =>
  h('table', { class: 'table-dense' }, [
    h('thead', h('tr', Array.from({ length: columns }, (_, i) => h('th', `Column ${i + 1}`)))),
    h('tbody', Array.from({ length: rows }, (_, r) => h('tr', Array.from({ length: columns }, (_, c) => h('td', `${r + 1}.${c + 1}`))))),
  ])

const meta = { title: 'UI/ScrollArea', component: ScrollArea, args: { label: 'Requests and limits' } } satisfies Meta<typeof ScrollArea>
export default meta
type Story = StoryObj<typeof meta>

/** Wider and longer than its box: the box scrolls, by keyboard too, and the page does not. */
export const Scrolls: Story = {
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'Quota'), h(ScrollArea, { ...args, style: { maxHeight: '12rem' } }, () => table(40, 30))]),
  async play({ canvas }) {
    const user = await realUser()
    const area = canvas.getByRole('region', { name: 'Requests and limits' })
    await user.keyboard('{Tab}')
    await expect(area).toHaveFocus()
    await user.keyboard('{End}')
    await waitFor(() => expect(area.scrollTop).toBeGreaterThan(0))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(area.scrollLeft).toBeGreaterThan(0))
  },
}
export const Fits: Story = { render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'Quota'), h(ScrollArea, args, () => table(3, 3))]) }
