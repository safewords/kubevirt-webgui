import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { defineComponent, h } from 'vue'
import { useRouter } from 'vue-router'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { press, screenOf } from '@/test/fixtures/datacenter'
import { user } from '@/test/fixtures/session'
import MySettings from './MySettings.vue'

const reload = fn()
const Screen = screenOf(MySettings)

const meta = {
  title: 'Datacenter/MySettings',
  component: MySettings,
  render: (args: Record<string, unknown>) =>
    defineComponent({
      setup() {
        reload.mockClear()
        useRouter().go = reload
        return () => h(Screen(args))
      },
    }),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj

export const Default: Story = {
  async play({ canvas }) {
    await expect(canvas.getByText(user.username)).toBeVisible()
    await expect(canvas.getByText(/every one of them is shown already/)).toBeVisible()
    await userEvent.selectOptions(canvas.getByLabelText('Resource tree view'), canvas.getAllByRole('option').at(-1)!)
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Show the task and cluster log panel' }))
    await userEvent.selectOptions(canvas.getByLabelText('Theme'), 'dark')
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('kve.ui')!)).toMatchObject({ theme: 'dark', taskPanelOpen: false }))
    await userEvent.selectOptions(canvas.getByLabelText('Theme'), 'light')
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'))
  },
}

export const ExtraNamespaces: Story = {
  parameters: { app: { denied: ['* namespaces'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/Your account cannot list namespaces/)).toBeVisible()
    await expect(canvas.getByText('None added')).toBeVisible()
    const field = canvas.getByLabelText('Namespace')
    await userEvent.type(field, 'Shop!{Enter}')
    await expect(await canvas.findByText(/^Use lowercase letters/)).toBeVisible()
    await userEvent.clear(field)
    await waitFor(() => expect(canvas.queryByText(/^Use lowercase letters/)).toBeNull())
    await userEvent.type(field, 'shop{Enter}')
    await userEvent.type(field, 'lab{Enter}')
    await userEvent.type(field, 'shop{Enter}')
    await expect(await canvas.findByText('shop is in the list already.')).toBeVisible()
    await expect(canvas.getAllByRole('listitem').map((li) => li.textContent!.trim())).toEqual(['lab', 'shop'])
    await press('Remove lab')
    await waitFor(() => expect(canvas.queryByText('lab')).toBeNull())
    await expect(field).toHaveFocus()
  },
}

/** It forgets this browser's choices and nothing else, then loads the page again. */
export const Reset: Story = {
  beforeEach: () => {
    localStorage.setItem('ceph-panel-tab', 'pools')
    localStorage.setItem('other', 'stays')
  },
  async play() {
    await press('Reset local preferences')
    await press('Cancel')
    await expect(reload).not.toHaveBeenCalled()
    await press('Reset local preferences')
    await press('Reset preferences')
    await waitFor(() => expect(reload).toHaveBeenCalledWith(0))
    await expect(localStorage.getItem('ceph-panel-tab')).toBeNull()
    await expect(localStorage.getItem('other')).toBe('stays')
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}
/** A browser that keeps nothing has nothing to forget. */
export const ResetWithoutStorage: Story = {
  beforeEach() {
    const { removeItem } = Storage.prototype
    Storage.prototype.removeItem = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    return () => void (Storage.prototype.removeItem = removeItem)
  },
  async play() {
    await press('Reset local preferences')
    await press('Reset preferences')
    await waitFor(() => expect(reload).toHaveBeenCalled())
  },
}
/** Signed in through single sign-on, with a long name and no namespace of their own. */
export const LongNames: Story = {
  parameters: { app: { gateway: { 'auth.resume': () => ({ user: { username: 'oidc:https://login.example.com/realms/engineering#ada.of.the.very.long.name@example.com', uid: '1', groups: ['oidc:/engineering/platform/virtualization/operators-with-a-long-group-name'] }, expires: 0 }) } } },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
