import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, waitFor } from 'storybook/test'
import { vm } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster } from '@/test/gateway'
import { closed } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import TagsDialog from './TagsDialog.vue'
import { APP, closedAgain, opened, vmDialog } from '@/test/fixtures/machines'

const meta = {
  title: 'Virtual machine/TagsDialog',
  component: TagsDialog as never,
  render: vmDialog(TagsDialog),
} satisfies Meta
export default meta
type Story = StoryObj

const save = () => screen.getByRole('button', { name: 'Save' })
const labels = () => theCluster().get(APP).metadata.labels

export const AddAndRemove: Story = {
  async play() {
    const user = await realUser()
    await opened()
    const input = screen.getByLabelText('Add a tag')
    await waitFor(() => expect(input).toHaveFocus())
    await user.keyboard('staging{Enter}{Enter}')
    await expect(await screen.findByRole('button', { name: 'Remove staging' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Remove production' }))
    await expect(input).toHaveFocus()
    // Whatever stands in the field counts too.
    await user.keyboard('blue')
    await user.click(save())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(labels()).toEqual({ 'tags.kubevirt-webgui/staging': '', 'tags.kubevirt-webgui/blue': '' })
  },
}

/** A tag somebody else added or removed since the dialog opened stays theirs. */
export const KeepsSomebodyElsesTags: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(await screen.findByRole('button', { name: 'Remove production' }))
    theCluster().change(APP, { metadata: { labels: { 'tags.kubevirt-webgui/theirs': '' } } })
    await expect(await screen.findByRole('button', { name: 'Remove theirs' })).toBeVisible()
    await user.click(save())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(labels()).toEqual({ 'tags.kubevirt-webgui/theirs': '' })
  },
}

/** Taken off and put back: nothing changed. */
export const PutBack: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.click(await screen.findByRole('button', { name: 'Remove production' }))
    await user.click(await screen.findByRole('button', { name: 'production' }))
    await user.click(save())
    await waitFor(() => expect(closed).toHaveBeenCalledWith(true))
    await expect(labels()).toEqual({ 'tags.kubevirt-webgui/production': '' })
  },
}

/** What cannot be a tag is said, and not thrown away on saving. */
export const NotATag: Story = {
  async play() {
    const user = await realUser()
    await opened()
    await user.fill(screen.getByLabelText('Add a tag'), 'two words')
    await expect(await screen.findByText(/at most 63 characters/)).toBeVisible()
    await user.keyboard('{Enter}')
    await expect(save()).toBeDisabled()
    await user.fill(screen.getByLabelText('Add a tag'), 'one ')
    await expect(save()).toBeEnabled()
    await expect(calls('resource.patch')).toEqual([])
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(403, 'Forbidden', 'virtualmachines.kubevirt.io "web-1" is forbidden') } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(save())
    await expect(await screen.findByRole('alert')).toHaveTextContent(/is forbidden/)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Saving: Story = {
  parameters: { app: { gateway: { 'resource.patch': never } } },
  async play() {
    const user = await realUser()
    await opened()
    await user.click(save())
    await expect(await screen.findByRole('button', { name: 'Saving…' })).toBeDisabled()
  },
}

export const LongAndMany: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: () => [
        vm('web-1', { metadata: { labels: { [`tags.kubevirt-webgui/${'a-very-long-tag-'.repeat(3)}x`]: '' } } }),
        vm('web-2', { metadata: { labels: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`tags.kubevirt-webgui/${'team-'.repeat(8)}${i}`, ''])) } }),
      ],
    },
  },
}

export const None: Story = {
  parameters: { app: { objects: () => [vm('web-1')] } },
  async play() {
    await expect(await screen.findByText('No tags')).toBeVisible()
    await expect(screen.queryByText('In use elsewhere:')).not.toBeInTheDocument()
  },
}

export const Closed: Story = { play: closedAgain }
