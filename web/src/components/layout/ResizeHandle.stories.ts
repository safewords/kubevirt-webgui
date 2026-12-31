import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fireEvent, expect, screen, userEvent } from 'storybook/test'
import { defineComponent, h, ref } from 'vue'
import ResizeHandle from './ResizeHandle.vue'

const meta = {
  title: 'Layout/ResizeHandle',
  component: ResizeHandle,
  args: { label: 'Width of the pane', edge: 'right', min: 100, max: 260, modelValue: 160 },
  render: (args) =>
    defineComponent({
      setup() {
        const size = ref(args.modelValue)
        const there = ref(true)
        return () => h('main', { class: 'pt-4' }, [
          h('div', { class: 'relative border border-line bg-surface-1 p-2', style: args.edge === 'right' ? { width: `${size.value}px`, height: '80px' } : { height: `${size.value}px`, width: '160px' } }, [`${size.value}`, there.value ? h(ResizeHandle, { ...args, modelValue: size.value, 'onUpdate:modelValue': (v: number) => (size.value = v) }) : null]),
          h('button', { class: 'btn mt-4', onClick: () => (there.value = !there.value) }, 'Take it away'),
        ])
      },
    }),
} satisfies Meta<typeof ResizeHandle>
export default meta
type Story = StoryObj<typeof meta>

const handle = () => screen.getByRole('separator')
const size = (value: number) => expect(handle()).toHaveAttribute('aria-valuenow', String(value))

/** Dragged, never past its ends; the right button does not drag. */
export const Drag: Story = {
  async play() {
    await fireEvent.pointerDown(handle(), { button: 2, clientX: 160 })
    await fireEvent.pointerMove(window, { clientX: 200 })
    await size(160)
    await fireEvent.pointerDown(handle(), { button: 0, clientX: 160 })
    await fireEvent.pointerMove(window, { clientX: 200 })
    await size(200)
    await fireEvent.pointerMove(window, { clientX: 900 })
    await size(260)
    await fireEvent.pointerUp(window)
    await fireEvent.pointerMove(window, { clientX: 120 })
    await size(260)
    // Pressed again before the release arrived: the new drag counts from here.
    await fireEvent.pointerDown(handle(), { button: 0, clientX: 260 })
    await fireEvent.pointerDown(handle(), { button: 0, clientX: 250 })
    await fireEvent.pointerMove(window, { clientX: 240 })
    await size(250)
    await fireEvent.pointerCancel(window)
  },
}

export const Keyboard: Story = {
  async play() {
    await userEvent.tab()
    await expect(handle()).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}')
    await size(176)
    await userEvent.keyboard('{ArrowUp}{a}')
    await size(176)
    await userEvent.keyboard('{End}')
    await size(260)
    await userEvent.keyboard('{Home}')
    await size(100)
  },
}

/** The top edge: up makes the pane higher. It can go in the middle of a drag. */
export const TopEdge: Story = {
  args: { edge: 'top', label: 'Height of the pane' },
  async play() {
    await expect(handle()).toHaveAttribute('aria-orientation', 'horizontal')
    handle().focus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}')
    await size(176)
    await fireEvent.pointerDown(handle(), { button: 0, clientY: 100 })
    await fireEvent.pointerMove(window, { clientY: 60 })
    await size(216)
    await fireEvent.click(screen.getByRole('button'))
    await fireEvent.pointerMove(window, { clientY: 20 })
    await fireEvent.click(screen.getByRole('button'))
    await size(216)
  },
}
