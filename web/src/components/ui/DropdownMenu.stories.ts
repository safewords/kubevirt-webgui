import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, reactive } from 'vue'
import { expect, fn, screen, waitFor } from 'storybook/test'
import { faPlay, faPowerOff, faRotateRight, faTrash, faUser } from '@fortawesome/free-solid-svg-icons'
import { dialog } from '@/test/story'
import { confirm } from '@/services/dialogs'
import { realUser } from '../../../.storybook/kit/user.js'
import DropdownMenu, { type MenuItem } from './DropdownMenu.vue'
import Modal from './Modal.vue'

const run = fn().mockName('run')
const item = (id: string, title: string, rest: Partial<MenuItem> = {}): MenuItem => ({ id, title, run: () => run(id), ...rest })
const items = [
  item('start', 'Start', { icon: faPlay }),
  item('restart', 'Restart', { icon: faRotateRight, hint: 'guest agent' }),
  item('resume', 'Resume', { disabled: true }),
  item('remove', 'Remove', { icon: faTrash, danger: true, divider: true }),
]

const meta = {
  title: 'UI/DropdownMenu',
  component: DropdownMenu,
  args: { items, title: 'Power', icon: faPowerOff },
  // Room for the menu, and something after it to move on to.
  render: (args) => () => h('main', { class: 'flex h-72 items-start gap-2' }, [h('h1', { class: 'sr-only' }, 'web-1'), h(DropdownMenu, args), h('button', { class: 'btn' }, 'After')]),
  beforeEach: () => void run.mockClear(),
} satisfies Meta<typeof DropdownMenu>
export default meta
type Story = StoryObj<typeof meta>

const entry = (name: string | RegExp) => screen.queryByRole('button', { name })

export const Closed: Story = {}

/** Closed again before it was even drawn. */
export const ClickedTwice: Story = {
  async play({ canvas }) {
    const power = canvas.getByRole('button', { name: 'Power' })
    power.click()
    power.click()
    await waitFor(() => expect(power).toHaveAttribute('aria-expanded', 'false'))
    await expect(entry(/^Restart/)).toBeNull()
  },
}

export const Chosen: Story = {
  async play({ canvas }) {
    const user = await realUser()
    const power = canvas.getByRole('button', { name: 'Power' })
    await expect(power).toHaveAttribute('aria-expanded', 'false')
    await user.click(power)
    await expect(power).toHaveAttribute('aria-expanded', 'true')
    await expect(entry('Resume')).toBeDisabled()
    await user.click(entry(/^Restart/)!)
    await expect(run).toHaveBeenCalledExactlyOnceWith('restart')
    await expect(entry(/^Restart/)).toBeNull()
    await expect(power).toHaveFocus()
  },
}

/** Tab goes through the entries and out of the menu, which closes behind it; Escape closes it from anywhere inside. */
export const ByKeyboard: Story = {
  async play({ canvas }) {
    const user = await realUser()
    const power = canvas.getByRole('button', { name: 'Power' })
    power.focus()
    await user.keyboard('{Escape}{Enter}{Tab}')
    await expect(entry('Start')).toHaveFocus()
    await user.keyboard('{Escape}')
    await expect(entry('Start')).toBeNull()
    await expect(power).toHaveFocus()
    await user.keyboard('{Enter}{Tab}{Tab}{Tab}{Tab}')
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus()
    await expect(entry('Start')).toBeNull()
  },
}

export const ClosesOnAClickElsewhere: Story = {
  async play({ canvas }) {
    const user = await realUser()
    const power = canvas.getByRole('button', { name: 'Power' })
    await user.click(power)
    await user.click(canvas.getByRole('button', { name: 'After' }))
    await waitFor(() => expect(entry('Start')).toBeNull())
    await user.click(power)
    await user.click(power)
    await expect(entry('Start')).toBeNull()
  },
}

/** The label does the usual thing, the arrow has the rest, and a dialog gives focus back to whichever was used. */
export const Split: Story = {
  args: {
    split: true,
    title: undefined,
    icon: undefined,
    items: [item('stop', 'Shut down', { run: () => void confirm({ title: 'Shut down web-1', message: 'The guest is asked to stop.', confirmText: 'Shut down' }) }), ...items],
  },
  async play({ canvas }) {
    const user = await realUser()
    const label = canvas.getByRole('button', { name: 'Shut down' })
    await user.click(label)
    await expect(await screen.findByRole('dialog', { name: 'Shut down web-1' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(label).toHaveFocus())
    const more = canvas.getByRole('button', { name: 'More Shut down actions' })
    await user.click(more)
    await user.click(entry('Start')!)
    await expect(run).toHaveBeenCalledExactlyOnceWith('start')
    await expect(more).toHaveFocus()
  },
}

export const SplitWithATitle: Story = { args: { split: true, title: 'Shut down' } }

/** Nothing to split off. */
export const SplitWithNothing: Story = { args: { split: true, items: [] } }

/** The menu of who is signed in: its own label, and more than entries. */
export const OwnContent: Story = {
  args: { title: undefined, icon: undefined, items: [item('out', 'Sign out')], align: 'right' },
  render: (args) => () =>
    h('main', { class: 'flex h-40 items-start justify-end' }, [
      h('h1', { class: 'sr-only' }, 'Datacenter'),
      h(DropdownMenu, args, { button: () => 'ada', default: () => h('p', { class: 'px-3 py-1 text-xs text-fg-muted' }, 'Signed in with a token') }),
    ]),
  async play({ canvas }) {
    const user = await realUser()
    await user.click(canvas.getByRole('button', { name: 'ada' }))
    await expect(canvas.getByText('Signed in with a token')).toBeVisible()
  },
}

/** Opened from the edge of a small screen it moves in, whichever side it is lined up with. */
export const AtTheEdgeOfAPhone: Story = {
  globals: { viewport: { value: 'phone320' } },
  render: () => () =>
    h('main', { class: 'space-y-40 pb-40' }, [
      h('h1', { class: 'sr-only' }, 'web-1'),
      h('div', { class: 'flex justify-end' }, h(DropdownMenu, { items: [item('long', 'Migrate to another node')], title: 'Left', icon: faUser })),
      h('div', h(DropdownMenu, { items: [item('other', 'Take a snapshot of it')], title: 'Right', align: 'right' })),
    ]),
  async play({ canvas }) {
    const user = await realUser()
    for (const [name, inside] of [['Left', 'Migrate to another node'], ['Right', 'Take a snapshot of it']]) {
      await user.click(canvas.getByRole('button', { name }))
      await waitFor(() => {
        const { left, right } = entry(inside)!.getBoundingClientRect()
        expect(left).toBeGreaterThanOrEqual(0)
        expect(right).toBeLessThanOrEqual(document.documentElement.clientWidth)
      })
      await user.keyboard('{Escape}')
    }
    // Left open, for the checks that follow every story.
    await user.click(canvas.getByRole('button', { name: 'Left' }))
  },
}

const state = reactive({ disabled: false })
export const DisabledWhileOpen: Story = {
  render: (args) => () => h('main', { class: 'h-60' }, [h('h1', { class: 'sr-only' }, 'web-1'), h(DropdownMenu, { ...args, disabled: state.disabled })]),
  async play({ canvas }) {
    const user = await realUser()
    state.disabled = false
    await user.click(canvas.getByRole('button', { name: 'Power' }))
    await expect(entry('Start')).toBeVisible()
    state.disabled = true
    await waitFor(() => expect(entry('Start')).toBeNull())
  },
}

/** Escape closes the menu first, and the dialog it is in only then. */
export const InADialog: Story = {
  render: (args) => dialog({ emits: ['close'], setup: (_, { emit }) => () => h(Modal, { title: 'Hardware', onClose: () => emit('close') }, () => h('div', { class: 'h-52' }, h(DropdownMenu, args))) })({}),
  async play() {
    const user = await realUser()
    await user.click(await screen.findByRole('button', { name: 'Power' }))
    await user.keyboard('{Escape}')
    await expect(entry('Start')).toBeNull()
    await expect(screen.getByRole('dialog', { name: 'Hardware' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}
