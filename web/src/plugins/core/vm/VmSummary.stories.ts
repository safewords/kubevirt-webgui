import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, userEvent, waitFor } from 'storybook/test'
import { ago, condition, DAY, HOUR, NAMESPACE, node, samples, SCREENSHOT, stoppedVm, vm, vmi } from '@/test/fixtures/objects'
import { APP, INSTANCE, scrollable } from '@/test/fixtures/machines'
import { calls, fail, theCluster, type Answer } from '@/test/gateway'
import { panel } from '@/test/story'
import VmSummary from './VmSummary.vue'

const usage: Answer = ({ emit }: any) => emit({ type: 'history', samples: samples() })
const picture: Answer = () => ({ dataUrl: SCREENSHOT, takenAt: Date.now() })
const usual = { 'metrics.vmi': usage, 'vm.screenshot': picture }

const meta = {
  title: 'Virtual machine/VmSummary',
  component: VmSummary as never,
  render: panel(VmSummary, { kind: 'vm', name: 'web-1', namespace: NAMESPACE }),
  parameters: { layout: 'fullscreen', app: { gateway: usual } },
  afterEach: scrollable,
} satisfies Meta
export default meta
type Story = StoryObj

/** The value beside a name in a list of facts. */
const fact = (canvas: any, name: string | RegExp) => canvas.getByText(name, { selector: 'dt' }).nextElementSibling as HTMLElement
const screenButton = (canvas: any) => canvas.findByRole('button', { name: /Console screenshot/ })

export const Running: Story = {
  parameters: {
    app: {
      gateway: {
        ...usual,
        'metrics.vmi': ({ emit }: any) => {
          const history = samples(1.2, 3 * 1024 ** 3)
          emit({ type: 'history', samples: history })
          // The last one again, then a new one.
          emit({ type: 'sample', sample: history.at(-1) })
          emit({ type: 'sample', sample: { ts: Date.now() + 1000, cpu: 1, memory: 2 * 1024 ** 3 } })
          emit({ type: 'heartbeat' })
        },
      },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText(/Debian GNU\/Linux 13/)).toBeVisible()
    await expect(fact(canvas, 'Uptime')).toHaveTextContent('3d')
    await expect(fact(canvas, 'Live migratable')).toHaveTextContent('yes')
    await expect(await canvas.findByText('2.0 GiB of 4.0 GiB')).toBeVisible()
    await expect(await screenButton(canvas)).toHaveTextContent('Open console')
    await userEvent.click(canvas.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(calls('vm.screenshot').length).toBeGreaterThan(1))
    await userEvent.click(await screenButton(canvas))
  },
}

/** Paused is not a restart: the uptime goes on, and so does its screen. */
export const Paused: Story = {
  parameters: { app: { objects: () => [vm('web-1', { status: { printableStatus: 'Paused' } }), vmi('web-1', { status: { conditions: [condition('Paused'), condition('Ready', 'False', '', '', HOUR)] } })], gateway: usual } },
  async play({ canvas }) {
    await expect(await screenButton(canvas)).toBeEnabled()
    await expect(fact(canvas, 'Uptime')).toHaveTextContent('3d')
    await expect(fact(canvas, 'Live migratable')).toHaveTextContent('not known yet')
    await expect(fact(canvas, 'Guest agent')).toHaveTextContent('not connected')
  },
}

/** It stops while a picture of its screen is on the way. */
export const StopsMeanwhile: Story = {
  parameters: { app: { gateway: { ...usual, 'vm.screenshot': (() => (calls('vm.screenshot').length === 1 ? picture : new Promise((done) => setTimeout(() => done({ dataUrl: SCREENSHOT }), 200)))) as Answer } } },
  async play({ canvas }) {
    await waitFor(() => expect(calls('vm.screenshot')).toHaveLength(1))
    theCluster().delete(INSTANCE)
    theCluster().change(APP, { status: { printableStatus: 'Stopped' } })
    await expect(await canvas.findByText('Not running')).toBeVisible()
    await new Promise((done) => setTimeout(done, 300))
    await expect(canvas.getByText('Not running')).toBeVisible()
    await expect(fact(canvas, 'Uptime')).toHaveTextContent('—')
  },
}

/** Off, and sized by an instance type: how much that is, is not in the VM. */
export const InstanceType: Story = {
  globals: { viewport: { value: 'phone320' } },
  parameters: {
    app: {
      objects: () => [
        stoppedVm('web-1', {
          metadata: { labels: null, annotations: { 'kubevirt-webgui/notes': `A long word: ${'x'.repeat(80)}\nSecond line` } },
          spec: { instancetype: { name: 'u1.medium' }, preference: { name: 'debian' }, template: { spec: { volumes: null, domain: { cpu: null, memory: null, resources: null, devices: { interfaces: null } } } } },
        }),
      ],
      gateway: usual,
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('u1.medium · preference debian')).toBeVisible()
    await expect(fact(canvas, 'Processors')).toHaveTextContent('set by its instance type')
    await expect(fact(canvas, 'Memory')).toHaveTextContent('set by its instance type')
    await expect(fact(canvas, 'Network')).toHaveTextContent('0 interfaces')
    await expect(canvas.getByText(/Second line/)).toBeVisible()
    await expect(calls('vm.screenshot')).toEqual([])
  },
}

export const Topology: Story = {
  parameters: { app: { objects: () => [stoppedVm('web-1', { spec: { template: { spec: { domain: { cpu: { sockets: 1, cores: 2, threads: 1, model: 'Westmere' } } } } } })], gateway: usual } },
  async play({ canvas }) {
    await expect(await canvas.findByText('(1 socket, 2 cores, 1 thread, Westmere)')).toBeVisible()
  },
}

export const NotMigratable: Story = {
  parameters: {
    app: {
      objects: () => [
        vm('web-1', { status: { stateChangeRequests: [{ action: 'Stop' }] } }),
        vmi('web-1', { spec: { domain: { cpu: null, memory: null, resources: null } }, status: { phaseTransitionTimestamps: null, conditions: [condition('LiveMigratable', 'False', 'DisksNotLiveMigratable', 'disk root is not shared')] } }),
      ],
      gateway: { ...usual, 'vm.screenshot': fail(500, 'Internal', 'the display did not answer') },
    },
  },
  async play({ canvas }) {
    await expect(await canvas.findByText('no (DisksNotLiveMigratable)')).toBeVisible()
    await expect(canvas.getByText('disk root is not shared')).toBeVisible()
    await expect(canvas.getByText('A state change is pending: Stop')).toBeVisible()
    await expect(await canvas.findByText('the display did not answer')).toBeVisible()
    await expect(fact(canvas, 'Uptime')).toHaveTextContent('3d')
    theCluster().change(INSTANCE, { status: { conditions: [condition('LiveMigratable', 'False')] } })
    await waitFor(() => expect(fact(canvas, 'Live migratable')).toHaveTextContent(/^no$/))
  },
}

export const NoFigures: Story = {
  parameters: { app: { gateway: { ...usual, 'metrics.vmi': (({ emit, end }: any) => (calls('metrics.vmi').length > 1 ? emit({ type: 'history', samples: samples() }) : end({ code: 'Forbidden', status: 403, message: 'pods/proxy is forbidden' }))) as Answer } } },
  async play({ canvas }) {
    await expect(await canvas.findByText('You may not see the usage figures')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(canvas.queryByText('You may not see the usage figures')).toBeNull())
  },
}

const waiting = (then: object, now: object, extra: object = {}) => ({
  app: {
    objects: () => [
      node('heron'),
      vm('web-1', { status: { printableStatus: 'ErrorUnschedulable' }, spec: { template: { spec: now } }, ...extra }),
      vmi('web-1', { metadata: { creationTimestamp: ago(DAY) }, spec: then, status: { phase: 'Scheduling', nodeName: null, interfaces: null, guestOSInfo: null, conditions: [condition('PodScheduled', 'False', 'Unschedulable', '0/1 nodes are available: 1 Insufficient memory.')] } }),
    ],
    gateway: usual,
  },
})

/** Changed since it was started: what is waiting still has the old settings. */
export const Unschedulable: Story = {
  parameters: waiting({ domain: { memory: { guest: '512Gi' }, cpu: { sockets: 1, cores: 8 } } }, { nodeSelector: { zone: 'a' }, domain: { memory: { guest: '4Gi' }, cpu: { sockets: 1, cores: 2 } } }),
  async play({ canvas }) {
    await expect(await canvas.findByText(/cannot be placed on any node/)).toBeVisible()
    await expect(canvas.getByText(/before your changes/)).toHaveTextContent('(memory 512Gi → 4Gi, vCPUs 8 → 2, placement (node selector, affinity or tolerations))')
    await expect(canvas.getByText(/lower this VM’s memory/)).toBeVisible()
    await expect(canvas.getByText('Not running')).toBeVisible()
  },
}

export const UnschedulableUnchanged: Story = {
  parameters: waiting({ domain: { memory: null, resources: { requests: { memory: '4Gi' } } } }, { domain: { memory: null, resources: { requests: { memory: '4Gi' } } } }, { status: { printableStatus: 'ErrorUnschedulable', conditions: [condition('RestartRequired')] } }),
  async play({ canvas }) {
    await expect(await canvas.findByText(/settings that need a restart/)).toBeVisible()
    theCluster().change(APP, { status: { conditions: [] } })
    await waitFor(() => expect(canvas.queryByText(/settings that need a restart/)).toBeNull())
  },
}

/** An instance that no VM stands behind. */
export const Standalone: Story = {
  parameters: { app: { objects: () => [vmi('web-1', { status: { conditions: [condition('PodScheduled', 'False', 'Unschedulable', '')], phase: 'Scheduling' } })], gateway: usual } },
  async play({ canvas }) {
    await expect(await canvas.findByText(/cannot be placed on any node/)).toBeVisible()
    await expect(fact(canvas, 'Status')).toHaveTextContent('Scheduling')
    await expect(fact(canvas, 'Tags')).toHaveTextContent('none')
  },
}
