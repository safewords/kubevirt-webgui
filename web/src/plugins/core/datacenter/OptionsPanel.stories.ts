import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h } from 'vue'
import { RouterLink } from 'vue-router'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { address, broken, closeDialog, press, says, screenOf, thing, without } from '@/test/fixtures/datacenter'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { condition, kubevirt, usualObjects } from '@/test/fixtures/objects'
import { calls, fail, never, theCluster } from '@/test/gateway'
import OptionsPanel from './OptionsPanel.vue'

const KUBEVIRT = { apiVersion: 'kubevirt.io/v1', resource: 'kubevirts', namespace: 'kubevirt', name: 'kubevirt' }
const cdiConfig = (status: Record<string, unknown>, spec: Record<string, unknown> = {}) => thing('cdi.kubevirt.io/v1beta1', 'CDIConfig', 'config', undefined, { spec, status })
const importer = () => [
  thing('cdi.kubevirt.io/v1beta1', 'CDI', 'cdi', undefined, { status: { phase: 'Deployed', observedVersion: 'v1.65.0' } }),
  cdiConfig(
    {
      uploadProxyURL: 'uploads.example.com',
      scratchSpaceStorageClass: 'fast',
      filesystemOverhead: { global: '0.06' },
      importProxy: { HTTPSProxy: 'http://proxy.example.com:3128' },
      defaultPodResourceRequirements: { requests: { cpu: '100m', memory: '60M' }, limits: { cpu: '750m', memory: '600M' } },
    },
    { featureGates: ['HonorWaitForFirstConsumer'] },
  ),
]
const everything = () =>
  kubevirt({
    spec: {
      configuration: {
        developerConfiguration: { featureGates: ['Snapshot', 'HotplugVolumes', 'SomethingNew'], memoryOvercommit: 120, cpuAllocationRatio: 8 },
        migrations: { completionTimeoutPerGiB: 150, progressTimeout: 150, allowPostCopy: true, allowAutoConverge: false, network: 'migrations' },
        evictionStrategy: 'LiveMigrate',
        vmRolloutStrategy: 'LiveUpdate',
        machineType: 'q35',
        vmStateStorageClass: 'fast',
      },
      workloadUpdateStrategy: { workloadUpdateMethods: ['LiveMigrate', 'Evict'], batchEvictionSize: 10, batchEvictionInterval: '1m0s' },
    },
    status: { operatorVersion: 'v1.9.0', observedKubeVirtRegistry: 'registry.example.com/kubevirt', defaultArchitecture: 'amd64', conditions: [condition('Available'), condition('Degraded', 'False')] },
  })

const meta = {
  title: 'Datacenter/OptionsPanel',
  component: OptionsPanel,
  render: screenOf(OptionsPanel),
  parameters: { layout: 'fullscreen', app: { objects: () => [...without('KubeVirt'), everything(), ...importer()] } },
} satisfies Meta
export default meta
type Story = StoryObj

const unsaved = () => screen.queryByText('Unsaved changes')
/** The changes saved: what was sent after the dry run. */
const patches = () => calls('resource.patch').filter((p) => !p.dryRun).map((p) => p.patch)

export const Default: Story = {
  async play({ canvas }) {
    await expect(await canvas.findByText('3 enabled')).toBeVisible()
    await expect(canvas.getByLabelText('Default machine type (amd64)')).toHaveValue('q35')
    await expect(await canvas.findByText('6.0%')).toBeVisible()
    await expect(canvas.getByText('requests 100m/60M, limits 750m/600M')).toBeVisible()
    await press('YAML of KubeVirt')
    await expect(await screen.findByRole('dialog', { name: 'KubeVirt' })).toBeVisible()
    await closeDialog()
    await press('YAML of CDIConfig')
    await expect(await screen.findByRole('dialog', { name: 'CDIConfig' })).toBeVisible()
    await closeDialog()
  },
}

/** Off and on again is no change, and a save sends what was changed and nothing else. */
export const Change: Story = {
  async play({ canvas }) {
    const snapshot = await canvas.findByRole('checkbox', { name: /^Snapshot/ })
    await waitFor(() => expect(snapshot).toBeEnabled())
    await userEvent.click(snapshot)
    await expect(unsaved()).toBeVisible()
    await userEvent.click(snapshot)
    await waitFor(() => expect(unsaved()).toBeNull())
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Evict' }))
    await userEvent.click(canvas.getByRole('checkbox', { name: /^NUMA/ }))
    await userEvent.selectOptions(canvas.getByLabelText('Post-copy'), 'disallow')
    await userEvent.selectOptions(canvas.getByLabelText('Eviction strategy (node drain)'), 'default (None)')
    await userEvent.clear(canvas.getByLabelText('Progress timeout (s)'))
    await userEvent.type(canvas.getByLabelText('Progress timeout (s)'), '300')
    await press('Save')
    await says('KubeVirt configuration saved')
    await expect(calls('resource.patch').map((p) => !!p.dryRun)).toEqual([true, false])
    await expect(patches()).toEqual([
      {
        spec: {
          configuration: { developerConfiguration: { featureGates: ['Snapshot', 'HotplugVolumes', 'SomethingNew', 'NUMA'] }, migrations: { progressTimeout: 300, allowPostCopy: false }, evictionStrategy: null },
          workloadUpdateStrategy: { workloadUpdateMethods: ['LiveMigrate'] },
        },
      },
    ])
    await expect(unsaved()).toBeNull()
  },
}

/** The rest of the fields, each written where KubeVirt looks for it. */
export const EveryField: Story = {
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByLabelText('Auto-converge')).toBeEnabled())
    const type = async (label: string, text: string) => {
      await userEvent.clear(canvas.getByLabelText(label))
      if (text) await userEvent.type(canvas.getByLabelText(label), text)
    }
    await type('Parallel migrations (cluster)', '')
    await type('Parallel outbound per node', '4')
    await type('Completion timeout per GiB (s)', '800')
    await type('Memory overcommit (%)', '150')
    await type('Persistent state storage class', 'archive')
    await type('Batch eviction interval', '2m0s')
    await userEvent.selectOptions(canvas.getByLabelText('Auto-converge'), 'default (off)')
    await userEvent.selectOptions(canvas.getByLabelText('VM rollout strategy'), 'Stage: changes apply on restart')
    await press('Save')
    await waitFor(() => expect(patches()).toEqual([
      {
        spec: {
          configuration: {
            migrations: { parallelMigrationsPerCluster: null, parallelOutboundMigrationsPerNode: 4, completionTimeoutPerGiB: 800, allowAutoConverge: null },
            developerConfiguration: { memoryOvercommit: 150 },
            vmRolloutStrategy: 'Stage',
            vmStateStorageClass: 'archive',
          },
          workloadUpdateStrategy: { batchEvictionInterval: '2m0s' },
        },
      },
    ]))
  },
}

/** An older version of KubeVirt kept the machine type elsewhere: emptied here, it must not come back. */
export const ClearMachineType: Story = {
  async play({ canvas }) {
    const machine = await canvas.findByLabelText('Default machine type (amd64)')
    await waitFor(() => expect(machine).toBeEnabled())
    await userEvent.clear(machine)
    for (const method of ['Evict', 'LiveMigrate']) await userEvent.click(canvas.getByRole('checkbox', { name: method }))
    await press('Save')
    await waitFor(() => expect(patches()).toEqual([{ spec: { configuration: { machineType: null }, workloadUpdateStrategy: { workloadUpdateMethods: null } } }]))
    await expect(machine).toHaveValue('')
  },
}

export const OtherGates: Story = {
  async play({ canvas }) {
    const field = await canvas.findByLabelText('Other gates')
    await waitFor(() => expect(field).toBeEnabled())
    await userEvent.type(field, 'Another{Enter}')
    await userEvent.type(field, 'Another')
    await press('Add')
    await expect(canvas.getByText('4 enabled')).toBeVisible()
    await press('Remove SomethingNew')
    await expect(canvas.queryByText('SomethingNew')).toBeNull()
    await expect(field).toHaveFocus()
    await press('Reset')
    await expect(canvas.getByText('SomethingNew')).toBeVisible()
  },
}

/** What someone else changed meanwhile stays as they left it. */
export const ChangedMeanwhile: Story = {
  async play({ canvas }) {
    const ratio = await canvas.findByLabelText('CPU allocation ratio')
    await waitFor(() => expect(ratio).toBeEnabled())
    await userEvent.clear(ratio)
    await userEvent.type(ratio, '4')
    theCluster().change(KUBEVIRT, { spec: { configuration: { migrations: { progressTimeout: 900 } } } })
    await expect(await canvas.findByText(/changed on the server while you were editing/)).toBeVisible()
    await press('Save')
    await waitFor(() => expect(patches()).toEqual([{ spec: { configuration: { developerConfiguration: { cpuAllocationRatio: 4 } } } }]))
    await waitFor(() => expect(canvas.getByLabelText('Progress timeout (s)')).toHaveValue('900'))
  },
}

export const NotANumber: Story = {
  async play({ canvas }) {
    const size = await canvas.findByLabelText('Batch eviction size')
    await waitFor(() => expect(size).toBeEnabled())
    await userEvent.type(size, '.5')
    await expect(canvas.queryByText('Use a whole number, 0 or more.')).toBeNull()
    await press('Save')
    await expect(await canvas.findByText('Use a whole number, 0 or more.')).toBeVisible()
    await waitFor(() => expect(size).toHaveFocus())
    await expect(calls('resource.patch')).toHaveLength(0)
    await userEvent.clear(size)
    await waitFor(() => expect(canvas.queryByText('Use a whole number, 0 or more.')).toBeNull())
    await press('Reset')
    await expect(canvas.queryByText(/^Some numbers are not right/)).toBeNull()
  },
}
export const SaveFails: Story = {
  parameters: { app: { gateway: { 'resource.patch': fail(422, 'Invalid', 'spec.configuration.migrations.bandwidthPerMigration: quantities must match the regular expression') } } },
  async play({ canvas }) {
    const bandwidth = await canvas.findByLabelText('Bandwidth per migration')
    await waitFor(() => expect(bandwidth).toBeEnabled())
    await userEvent.clear(bandwidth)
    await userEvent.type(bandwidth, 'fast')
    await press('Save')
    await expect(await canvas.findByText(/quantities must match/)).toBeVisible()
    await expect(bandwidth).toHaveValue('fast')
    await expect(unsaved()).toBeVisible()
  },
}

/** Leaving with changes asks first; without, it does not. */
export const Leave: Story = {
  render: (args: Record<string, unknown>) => {
    const Screen = screenOf(OptionsPanel)(args)
    return () => [h(Screen), h(RouterLink, { to: '/dc/summary' }, () => 'Summary'), ' ', h(RouterLink, { to: '/dc?tree=folders' }, () => 'Same page')]
  },
  async play({ canvas }) {
    const leaving = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    const network = await canvas.findByLabelText('Dedicated migration network')
    await waitFor(() => expect(network).toBeEnabled())
    await expect(leaving()).toBe(false)
    await userEvent.type(network, '-2')
    await expect(leaving()).toBe(true)
    const go = (to: string) => userEvent.click(canvas.getByRole('link', { name: to }))
    await go('Summary')
    await expect(await screen.findByRole('dialog', { name: 'Leave without saving' })).toBeVisible()
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(address()).toBe('/dc')
    await go('Same page')
    await waitFor(() => expect(address()).toBe('/dc?tree=folders'))
    await go('Summary')
    await press('Discard changes')
    await waitFor(() => expect(address()).toBe('/dc/summary'))
  },
}

export const ReadOnly: Story = {
  parameters: { app: { denied: ['patch kubevirts'] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You can view this configuration but not change it.')).toBeVisible()
    await expect(canvas.getByLabelText('Post-copy')).toBeDisabled()
  },
}
/** Just installed: nothing configured, nothing reported. */
export const Bare: Story = {
  parameters: { app: { objects: () => [...without('KubeVirt'), thing('kubevirt.io/v1', 'KubeVirt', 'kubevirt', 'kubevirt'), cdiConfig({ defaultPodResourceRequirements: { requests: { cpu: '100m' } } }, { uploadProxyURLOverride: 'uploads.example.com' })] } },
  async play({ canvas }) {
    await expect(await canvas.findByText('0 enabled')).toBeVisible()
    await expect(await canvas.findByText('uploads.example.com')).toBeVisible()
    await waitFor(() => expect(canvas.getByLabelText('Dedicated migration network')).toBeEnabled())
    await userEvent.type(canvas.getByLabelText('Dedicated migration network'), 'migrations')
    await press('Save')
    await waitFor(() => expect(patches()).toEqual([{ spec: { configuration: { migrations: { network: 'migrations' } } } }]))
  },
}
export const NoKubevirtObject: Story = {
  parameters: { app: { objects: () => without('KubeVirt') } },
  async play({ canvas }) {
    await expect(await canvas.findByText('No KubeVirt resource was found.')).toBeVisible()
  },
}
export const NotInstalled: Story = {
  parameters: { app: { gateway: { 'cluster.discovery': () => discoveryWithout('kubevirt.io', 'cdi.kubevirt.io') } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('KubeVirt is not installed')).toBeVisible()
  },
}
export const Loading: Story = {
  parameters: { app: { gateway: { 'watch kubevirts': never, 'watch cdiconfigs': never } } },
  async play({ canvas }) {
    await expect(await canvas.findAllByText('Loading…')).toHaveLength(2)
  },
}
export const Failed: Story = {
  parameters: { app: { gateway: { 'watch kubevirts': broken, 'watch cdiconfigs': broken } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('Could not load the KubeVirt configuration')).toBeVisible()
    await expect(await canvas.findByText('Could not load the CDI configuration')).toBeVisible()
    await expect(canvas.queryByText('Loading…')).toBeNull()
  },
}
export const Phone: Story = { globals: { viewport: { value: 'phone320' } }, parameters: { app: { objects: usualObjects } } }
