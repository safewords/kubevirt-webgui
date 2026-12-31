import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { policy, says } from '@/test/fixtures/datacenter'
import { calls, fail, theCluster } from '@/test/gateway'
import { closed, dialog } from '@/test/story'
import { realUser } from '../../../../.storybook/kit/user.js'
import YamlDialog from './YamlDialog.vue'

const POLICIES = { apiVersion: 'migrations.kubevirt.io/v1alpha1', resource: 'migrationpolicies' }
const slow = () => policy('slow-lane', { metadata: { managedFields: [{ manager: 'kubectl' }] }, spec: { bandwidthPerMigration: '64Mi' } })

const meta = {
  title: 'Datacenter/YamlDialog',
  component: YamlDialog,
  render: dialog(YamlDialog),
  args: { title: 'Migration policy slow-lane', mode: 'edit', object: slow(), resourceRef: POLICIES },
  parameters: { app: { objects: () => [slow()] } },
} satisfies Meta<typeof YamlDialog>
export default meta
type Story = StoryObj<typeof meta>

const editor = () => screen.getByRole('textbox', { name: /^YAML of/ })
/** Replace what is in the editor by pasting. */
async function write(text: string) {
  const user = await realUser()
  editor().focus()
  await user.keyboard('{ControlOrMeta>}a{/ControlOrMeta}')
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  editor().dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
}

export const Edit: Story = {
  async play() {
    await expect(editor()).toHaveTextContent('bandwidthPerMigration: 64Mi')
    await expect(editor()).not.toHaveTextContent('managedFields')
    await write(`apiVersion: migrations.kubevirt.io/v1alpha1\nkind: MigrationPolicy\nmetadata:\n  name: slow-lane\nspec:\n  bandwidthPerMigration: 128Mi\n`)
    await userEvent.click(screen.getByRole('button', { name: 'Validate' }))
    await expect(await screen.findByText(/The API server accepts this/)).toBeVisible()
    await expect(calls('resource.replace')[0]).toMatchObject({ dryRun: true, name: 'slow-lane' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(theCluster().list(POLICIES)[0].spec.bandwidthPerMigration).toBe('128Mi')
  },
}

/** The server accepted what was there before, not this. */
export const ChangedAfterValidating: Story = {
  async play() {
    await userEvent.click(screen.getByRole('button', { name: 'Validate' }))
    await screen.findByText(/The API server accepts this/)
    await write('metadata: {name: slow-lane, labels: 7}')
    await waitFor(() => expect(screen.queryByText(/The API server accepts this/)).toBeNull())
  },
}

/** A changed name would write over another object. */
export const RenamedWhileEditing: Story = {
  async play() {
    await write('kind: MigrationPolicy\nmetadata:\n  name: fast-lane\n')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByText(/this edits slow-lane/)).toBeVisible()
    await expect(calls('resource.replace')).toHaveLength(0)
  },
}

/** Escape does not throw work away. */
export const ClosedHalfway: Story = {
  async play() {
    const user = await realUser()
    await write('metadata: {name: slow-lane}')
    // The first Escape leaves the editor, the second the dialog.
    await user.keyboard('{Escape}{Escape}')
    await expect(await screen.findByRole('dialog', { name: 'Discard your changes' })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard your changes' })).toBeNull())
    await expect(editor()).toHaveTextContent('metadata: {name: slow-lane}')
    await expect(closed).not.toHaveBeenCalled()
    await userEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0])
    await userEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
    await waitFor(() => expect(closed).toHaveBeenCalledWith(undefined))
  },
}

export const Create: Story = {
  args: { title: 'Create migration policy', mode: 'create', object: null, resourceRef: null },
  async play() {
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await expect(await screen.findByText(/needs metadata.name/)).toBeVisible()
    await write('kind: Unheard\nmetadata: {name: new-lane}')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await expect(await screen.findByText(/cannot tell where a Unheard belongs/)).toBeVisible()
    await write('metadata: {name: new-lane}')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await expect(await screen.findByText(/cannot tell where a document belongs/)).toBeVisible()
    await write('apiVersion: migrations.kubevirt.io/v1alpha1\nkind: MigrationPolicy\nmetadata:\n  name: new-lane\n')
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(closed).toHaveBeenCalled())
    await expect(theCluster().list(POLICIES).map((p) => p.metadata.name)).toContain('new-lane')
  },
}

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.replace': fail(422, 'Invalid', 'MigrationPolicy "slow-lane" is invalid: spec.bandwidthPerMigration: quantities must match the regular expression') } } },
  async play() {
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect(await screen.findByText(/quantities must match/)).toBeVisible()
    await expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  },
}

export const View: Story = {
  args: { title: 'StorageClass fast', mode: 'view' },
  async play() {
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void (copied = text) } })
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await says('Copied to clipboard')
    await expect(copied).toContain('name: slow-lane')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } })
    document.execCommand = () => false
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await says('Could not copy')
    Reflect.deleteProperty(navigator, 'clipboard')
    Reflect.deleteProperty(document, 'execCommand')
    await expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' })[1])
    await waitFor(() => expect(closed).toHaveBeenCalled())
  },
}

export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
