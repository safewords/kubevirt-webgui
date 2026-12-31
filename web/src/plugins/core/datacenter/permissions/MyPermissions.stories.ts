import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { accessRules, press } from '@/test/fixtures/datacenter'
import { calls, never } from '@/test/gateway'
import MyPermissions from './MyPermissions.vue'

const meta = {
  title: 'Datacenter/Permissions/MyPermissions',
  component: MyPermissions,
  args: { namespaces: ['lab', 'virtual-machines'], initial: 'virtual-machines' },
  parameters: { layout: 'fullscreen', app: { denied: ['delete *'], gateway: { 'access.rules': () => accessRules() } } },
} satisfies Meta<typeof MyPermissions>
export default meta
type Story = StoryObj<typeof meta>

/** What each answer is, in words, and the rules it comes from. */
export const Default: Story = {
  async play({ canvas }) {
    const machines = within(canvas.getByRole('rowheader', { name: /^Virtual machines kubevirt/ }).closest('tr')!)
    await waitFor(() => expect(machines.getAllByText('not allowed')).toHaveLength(1))
    await expect(machines.getAllByText('allowed').length).toBeGreaterThan(2)
    const rules = within(await canvas.findByRole('region', { name: 'Effective rules in virtual-machines' }))
    await expect(rules.getByText('virtualmachines, virtualmachineinstances')).toBeVisible()
    await userEvent.type(canvas.getByLabelText('Filter rules'), 'secrets')
    await waitFor(() => expect(rules.queryByText('virtualmachines, virtualmachineinstances')).toBeNull())
    await expect(rules.getByText('web-1-cloudinit')).toBeVisible()
    await userEvent.type(canvas.getByLabelText('Filter rules'), 'nothing')
    await expect(await rules.findByText('No rules match this filter')).toBeVisible()
    await userEvent.click(canvas.getByText('1 rule for URLs that are not resources'))
    await expect(canvas.getByText('get /healthz /version')).toBeVisible()
  },
}

let release: () => void
/** The answer for the namespace someone left comes late, and must not be shown for the one they are in. */
export const LateAnswer: Story = {
  parameters: {
    app: {
      gateway: {
        'access.rules': ({ params }: any) =>
          params.namespace === 'lab' ? accessRules({ resourceRules: [{ verbs: ['get'], apiGroups: [''], resources: ['pods'] }] }) : new Promise((resolve) => (release = () => resolve(accessRules()))),
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
    await userEvent.selectOptions(canvas.getByLabelText('Namespace'), 'lab')
    await expect(await canvas.findByText('pods')).toBeVisible()
    release()
    await new Promise((resolve) => setTimeout(resolve, 100))
    await expect(canvas.getByText('pods')).toBeVisible()
    await expect(canvas.queryByText('virtualmachines, virtualmachineinstances')).toBeNull()
  },
}
let refuse: () => void
export const LateFailure: Story = {
  parameters: {
    app: {
      gateway: {
        'access.rules': ({ params }: any) => (params.namespace === 'lab' ? accessRules() : new Promise((_, reject) => (refuse = () => reject({ code: 'Timeout', status: 504, message: 'the API server did not answer' })))),
      },
    },
  },
  async play({ canvas }) {
    await waitFor(() => expect(calls('access.rules')).toHaveLength(1))
    await userEvent.selectOptions(canvas.getByLabelText('Namespace'), 'lab')
    await expect(await canvas.findByText('virtualmachines, virtualmachineinstances')).toBeVisible()
    refuse()
    await new Promise((resolve) => setTimeout(resolve, 100))
    await expect(canvas.queryByText('Could not load your permissions')).toBeNull()
  },
}

let failing = true
export const Failed: Story = {
  parameters: {
    app: {
      gateway: {
        'access.rules': () => {
          if (failing) throw { code: 'Timeout', status: 504, message: 'the API server did not answer' }
          return accessRules()
        },
      },
    },
  },
  beforeEach: () => void (failing = true),
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load your permissions')).toBeVisible()
    failing = false
    await press('Try again')
    await expect(await canvas.findByText('virtualmachines, virtualmachineinstances')).toBeVisible()
    await press('Refresh')
    await waitFor(() => expect(calls('access.rules')).toHaveLength(3))
  },
}
/** An authorizer that cannot list its rules, and says why or not. */
export const Incomplete: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules({ incomplete: true, evaluationError: 'webhook authorizer does not support user rule resolution', nonResourceRules: [], resourceRules: [{ verbs: ['*'] }] }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/webhook authorizer does not support/)).toBeVisible()
    await userEvent.type(canvas.getByLabelText('Filter rules'), 'nodes')
    await expect(await canvas.findByText('No rules match this filter')).toBeVisible()
  },
}
export const IncompleteWithoutReason: Story = {
  parameters: { app: { gateway: { 'access.rules': () => accessRules({ incomplete: true }) } } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/says this list is not complete\./)).toBeVisible()
  },
}
/** An API server that answers with nothing. */
export const Nothing: Story = {
  parameters: { app: { denied: ['* *'], gateway: { 'access.rules': () => null } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may do nothing in this namespace')).toBeVisible()
    await waitFor(() => expect(canvas.queryByText('allowed')).toBeNull())
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'access.rules': never, 'access.can': never } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Loading…')).toBeVisible()
    await expect(canvas.getAllByText('not known yet')[0]).toBeInTheDocument()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } } }
