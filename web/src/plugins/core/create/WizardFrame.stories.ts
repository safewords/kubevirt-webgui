import { ref } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { faCheck, faDesktop, faGear, faHardDrive } from '@fortawesome/free-solid-svg-icons'
import { realUser } from '../../../../.storybook/kit/user.js'
import WizardFrame from './WizardFrame.vue'

const left = fn().mockName('left')
const meta = {
  title: 'Create/WizardFrame',
  args: {
    title: 'Create: Something',
    icon: faDesktop,
    steps: [
      { id: 'general', title: 'General', icon: faGear },
      { id: 'disks', title: 'Disks', icon: faHardDrive },
      { id: 'confirm', title: 'Confirm', icon: faCheck },
    ],
    marked: [],
  },
  render: (args) => ({
    components: { WizardFrame },
    setup() {
      const step = ref('general')
      left.mockClear()
      return { args, step, left }
    },
    template: `<main><h1 class="sr-only">A page</h1>
      <WizardFrame v-model="step" v-bind="args" @leave="left">
        <p>The form of {{ step }}</p>
        <template #finish><button type="button" class="btn btn-primary">Finish</button></template>
      </WizardFrame></main>`,
  }),
} satisfies Meta<any>
export default meta
type Story = StoryObj<any>

const steps = () => within(screen.getByRole('navigation', { name: 'Steps' }))
const button = (name: string) => screen.getByRole('button', { name })

/** Back and Next, or straight to a step. The focus goes along. */
export const Default: Story = {
  async play() {
    await expect(button('Back')).toBeDisabled()
    await expect(screen.queryByRole('button', { name: 'Finish' })).toBeNull()
    await userEvent.click(button('Next'))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Disks, step 2 of 3' })).toHaveFocus())
    await expect(steps().getByRole('button', { name: 'Disks' })).toHaveAttribute('aria-current', 'step')
    await userEvent.click(steps().getByRole('button', { name: 'Confirm' }))
    await expect(button('Finish')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    await userEvent.click(button('Back'))
    await expect(screen.getByText('The form of disks')).toBeVisible()
  },
}
/** A step with a problem can be found, also without seeing colours. */
export const Marked: Story = {
  args: { marked: ['disks'] },
  play: async () => expect(steps().getByRole('button', { name: /Disks\s*needs attention/ })).toBeVisible(),
}
export const Locked: Story = {
  args: { locked: ['disks', 'confirm'] },
  async play() {
    await expect(button('Next')).toBeDisabled()
    await expect(steps().getByRole('button', { name: 'Disks' })).toBeDisabled()
  },
}
/** Leaving is asked for, not done: the wizard decides. */
export const Leaving: Story = {
  async play() {
    await userEvent.click(button('Cancel'))
    await expect(left).toHaveBeenCalledTimes(1)
    await (await realUser()).keyboard('{Escape}')
    await waitFor(() => expect(left).toHaveBeenCalledTimes(2))
    await expect(screen.getByRole('dialog', { name: 'Create: Something' })).toBeVisible()
  },
}
export const Busy: Story = {
  args: { busy: true },
  async play() {
    await expect(button('Cancel')).toBeDisabled()
    await (await realUser()).keyboard('{Escape}')
    await expect(left).not.toHaveBeenCalled()
  },
}
export const Phone: Story = {
  globals: { viewport: { value: 'phone320' } },
  args: { marked: ['disks'], title: 'Create: Something with quite a long name' },
  play: async () => expect(steps().getAllByRole('button')).toHaveLength(3),
}
