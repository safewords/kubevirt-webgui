import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, reactive, type FunctionalComponent } from 'vue'
import { EditorView } from 'codemirror'
import { expect, fn, screen, userEvent, waitFor } from 'storybook/test'
import { NAMESPACE, vm } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster, type Asked } from '@/test/gateway'
import { panel } from '@/test/story'
import type { KObject } from '@/api/types'
import type { ObjectContext } from '@/plugins/registry'
import ResourceYaml from './ResourceYaml.vue'

const Shown: FunctionalComponent<{ ctx: ObjectContext; readonly?: boolean }> = ({ ctx, readonly }) => h(ResourceYaml, { object: ctx.object, readonly })
Shown.props = ['ctx', 'readonly']

const meta = {
  title: 'Common/ResourceYaml',
  component: ResourceYaml,
  args: { object: null },
  render: ({ object: _, ...args }) => panel(Shown, { kind: 'vm', name: 'web-1', namespace: NAMESPACE })(args),
} satisfies Meta<typeof ResourceYaml>
export default meta
type Story = StoryObj<typeof meta>

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const shownText = () => view().state.doc.toString()
/** Type `to` in place of `from`. */
const change = (from: string, to: string) => {
  const at = shownText().indexOf(from)
  view().dispatch({ changes: { from: at, to: at + from.length, insert: to } })
}
const edit = async () => {
  await waitFor(() => expect(button('Edit')).toBeEnabled())
  await userEvent.click(button('Edit'))
}
const vms = { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: NAMESPACE, name: 'web-1' }
/** Someone else changes the machine. */
const changedElsewhere = () => theCluster().patch(vms, { metadata: { labels: { team: 'web' } } })

/** What the server has, and it follows what happens there. */
export const Reading: Story = {
  async play() {
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'VirtualMachine web-1 as YAML' })).toBeVisible())
    changedElsewhere()
    await waitFor(() => expect(shownText()).toContain('team: web'))
  },
}

export const ReadOnly: Story = {
  args: { readonly: true },
  async play() {
    await waitFor(() => expect(button('Copy')).toBeVisible())
    await expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  },
}

/** A dry run says yes to one text; the next keystroke makes it another. */
export const Validated: Story = {
  async play() {
    await edit()
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus())
    change('cores: ', 'cores: 1')
    await userEvent.click(button(/^Validate/))
    await waitFor(() => expect(screen.getByText('The API server accepts this')).toBeVisible())
    await expect(calls('resource.replace')).toMatchObject([{ ...vms, dryRun: true }])
    change('cores: 1', 'cores: 9')
    await waitFor(() => expect(screen.queryByText('The API server accepts this')).toBeNull())
  },
}

/** After saving, it shows what the server made of it. */
export const Saved: Story = {
  async play() {
    await edit()
    change('cores: ', 'cores: 1')
    await userEvent.click(button('Save'))
    await waitFor(() => expect(screen.getByText('VirtualMachine web-1 updated')).toBeVisible())
    await expect(calls('resource.replace')).toHaveLength(1)
    await expect(button('Edit')).toHaveFocus()
    await expect(shownText()).toContain(`resourceVersion: '${theCluster().get(vms).metadata.resourceVersion}'`)
  },
}

/** The answer comes before the watch has told of the change. */
export const SavedBeforeTheWatch: Story = {
  parameters: { app: { gateway: { 'resource.replace': ({ params }: Asked) => ({ ...params.body, metadata: { ...params.body.metadata, resourceVersion: '7001' } }) } } },
  async play() {
    await edit()
    change('cores: ', 'cores: 1')
    await userEvent.click(button('Save'))
    await waitFor(() => expect(shownText()).toContain("resourceVersion: '7001'"))
  },
}

/** Nothing can be typed that would not be saved. */
export const Saving: Story = {
  parameters: { app: { gateway: { 'resource.replace': never } } },
  async play() {
    await edit()
    await userEvent.click(button('Save'))
    await waitFor(() => expect(view().state.readOnly).toBe(true))
    await expect(button('Discard')).toBeDisabled()
  },
}

/** Someone else changes it: what is typed stays, with a warning. Before anything is typed the new version is simply there. */
export const ChangedWhileEditing: Story = {
  async play() {
    await edit()
    changedElsewhere()
    await waitFor(() => expect(shownText()).toContain('team: web'))
    await expect(screen.queryByText(/changed on the server/)).toBeNull()
    change('team: web', 'team: ops')
    theCluster().patch(vms, { metadata: { labels: { tier: 'front' } } })
    await waitFor(() => expect(screen.getByText(/changed on the server/)).toBeVisible())
    await expect(shownText()).toContain('team: ops')
    await userEvent.click(button('Save'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Not saved/))
    await expect(screen.getByRole('alert')).toHaveTextContent('the object has been modified')
    await userEvent.click(button('Discard'))
    await waitFor(() => expect(shownText()).toContain('tier: front'))
    await expect(screen.queryByRole('alert')).toBeNull()
    await expect(button('Edit')).toHaveFocus()
  },
}

export const DeletedWhileEditing: Story = {
  async play() {
    await edit()
    change('cores: ', 'cores: 1')
    theCluster().delete(vms)
    await waitFor(() => expect(screen.getByText(/^This object was deleted/)).toBeVisible())
    await expect(button('Save')).toBeDisabled()
    await expect(shownText()).toContain('cores: 1')
    await expect(screen.getByRole('textbox', { name: 'The deleted object as YAML' })).toBeVisible()
    await userEvent.click(button('Discard'))
    await waitFor(() => expect(screen.getByText('There is no object to show.')).toBeVisible())
  },
}

/** It says what is wrong with the text, and asks the server nothing. */
export const NotYaml: Story = {
  async play() {
    await edit()
    change('metadata:', 'metadata: [')
    changedElsewhere()
    await userEvent.click(button(/^Validate/))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Not accepted.*This is not valid YAML/))
    await expect(calls('resource.replace')).toEqual([])
  },
}

const refusedText = (text: string, message: string): Story => ({
  async play() {
    await edit()
    view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } })
    await userEvent.click(button('Save'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message))
    await expect(calls('resource.replace')).toEqual([])
  },
})
export const Emptied = refusedText('', 'This is not valid YAML.')
export const JustNull = refusedText('null', 'The document needs metadata.name.')
export const JustAWord = refusedText('hello', 'The document needs metadata.name.')
export const Nameless = refusedText('kind: VirtualMachine', 'The document needs metadata.name.')
/** Under another name it would write over a different machine. */
export const Renamed = refusedText('kind: VirtualMachine\nmetadata:\n  name: database', 'The name of an object cannot be changed. This is VirtualMachine web-1.')

export const Refused: Story = {
  parameters: { app: { gateway: { 'resource.replace': fail(422, 'Invalid', 'admission webhook "virtualmachine-validator.kubevirt.io" denied the request: spec.template.spec.domain.cpu.cores must be greater than 0') } } },
  async play() {
    await edit()
    await userEvent.click(button(/^Validate/))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/^Not accepted.*denied the request/))
    await expect(button('Save')).toBeEnabled()
  },
}

export const NotAllowed: Story = {
  parameters: { app: { denied: ['update virtualmachines'] } },
  async play() {
    await waitFor(() => expect(screen.getByText('You do not have permission to change this.')).toBeVisible())
    await expect(button('Edit')).toBeDisabled()
  },
}

export const Copied: Story = {
  async play() {
    await waitFor(() => expect(button('Copy')).toBeVisible())
    const execCommand = document.execCommand
    const writeText = navigator.clipboard.writeText
    const written = fn(async () => {})
    try {
      navigator.clipboard.writeText = written
      await userEvent.click(button('Copy'))
      await waitFor(() => expect(screen.getByText('Copied to clipboard')).toBeVisible())
      await expect(written).toHaveBeenCalledWith(shownText())
      navigator.clipboard.writeText = () => Promise.reject(new Error('not allowed'))
      document.execCommand = () => false
      await userEvent.click(button('Copy'))
      await waitFor(() => expect(screen.getByText('Could not copy')).toBeVisible())
    } finally {
      document.execCommand = execCommand
      navigator.clipboard.writeText = writeText
    }
  },
}

const given = reactive({ object: null as KObject | null })
const policy = (name: string, namespace = NAMESPACE) => ({ ...vm(name, {}, namespace), apiVersion: undefined, kind: undefined }) as unknown as KObject
/** Items of a list have no kind of their own, so where they live is given. The next one starts afresh. */
export const AnotherObject: Story = {
  render: () => () => h('main', [h('h1', { class: 'sr-only' }, 'Policies'), h(ResourceYaml, { object: given.object, resourceRef: { apiVersion: 'v1', resource: 'configmaps' } })]),
  beforeEach: () => void (given.object = policy('allow-web')),
  async play() {
    await edit()
    await expect(screen.getByRole('textbox', { name: 'Object allow-web as YAML' })).toBeVisible()
    change('name: allow-web', 'name: half-typed')
    given.object = policy('allow-web', 'media')
    await waitFor(() => expect(button('Edit')).toBeVisible())
    await expect(shownText()).not.toContain('half-typed')
  },
}

/** Nothing this app knows how to save. */
export const UnknownKind: Story = {
  render: () => () => h('main', [h('h1', { class: 'sr-only' }, 'Something'), h(ResourceYaml, { object: { ...vm('thing'), kind: 'Mystery' } as KObject })]),
  play: () => expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull(),
}
export const NoObject: Story = {
  render: () => () => h('main', [h('h1', { class: 'sr-only' }, 'Nothing'), h(ResourceYaml, { object: null })]),
  play: ({ canvas }) => expect(canvas.getByText('There is no object to show.')).toBeVisible(),
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, play: edit }
