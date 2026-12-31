import { effectScope } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { startApp } from '@/test/app'
import { condition, node } from '@/test/fixtures/objects'
import { useInventory } from '@/plugins/core/inventory'
import { useCpuModels } from './cpuModels'

const scope = effectScope()
afterEach(() => vi.restoreAllMocks())

/** A node whose host CPU is `host` and which runs the named models. */
const machine = (name: string, host: string | null, models: string[], extra = {}) => {
  const made = node(name, extra)
  made.metadata.labels = {
    'kubevirt.io/schedulable': 'true',
    ...(host ? { [`host-model-cpu.node.kubevirt.io/${host}`]: 'true' } : {}),
    ...Object.fromEntries(models.map((m) => [`cpu-model.node.kubevirt.io/${m}`, 'true'])),
    'cpu-model.node.kubevirt.io/Penryn': 'false',
    ...(extra as any).metadata?.labels,
  }
  return made
}

async function on(...nodes: ReturnType<typeof node>[]) {
  await startApp({ objects: () => nodes })
  const models = scope.run(useCpuModels)!
  await vi.waitFor(() => expect(useInventory().nodes).toHaveLength(nodes.length))
  return models
}

it('suggests the most capable model that every node runs', async () => {
  const { common, mixed, hostModels } = await on(
    machine('heron', 'EPYC-Rome', ['EPYC', 'EPYC-Rome-v4', 'SandyBridge', 'Nehalem', 'abacus', 'zebra']),
    machine('kestrel', 'Skylake-Client', ['Skylake-Client', 'SandyBridge', 'Nehalem', 'EPYC', 'abacus', 'zebra']),
  )
  expect(hostModels.value).toEqual({ heron: 'EPYC-Rome', kestrel: 'Skylake-Client' })
  expect(mixed.value).toBe(true)
  expect(common.value).toEqual(['EPYC', 'SandyBridge', 'Nehalem', 'abacus', 'zebra'])
})

it('counts only nodes that are ready and run VMs', async () => {
  const { hostModels, mixed } = await on(
    machine('heron', null, ['EPYC']),
    machine('kestrel', 'EPYC', ['EPYC'], { status: { conditions: [condition('Ready', 'False')] } }),
    machine('plover', 'EPYC', ['EPYC'], { metadata: { labels: { 'kubevirt.io/schedulable': 'false' } } }),
    { ...node('wren'), metadata: { ...node('wren').metadata, labels: undefined } },
  )
  expect(hostModels.value).toEqual({ heron: 'unknown' })
  expect(mixed.value).toBe(false)
})

it('says which version a node runs when the plain name runs nowhere', async () => {
  const { unrunnable, runnableOn } = await on(machine('heron', 'EPYC-Rome', ['EPYC-Rome-v4', 'EPYC']), machine('kestrel', 'EPYC-Rome', ['EPYC-Rome-v4', 'EPYC-Rome-v2']))
  expect(runnableOn.value.get('EPYC-Rome-v4')).toEqual(['heron', 'kestrel'])
  expect(unrunnable('EPYC-Rome')).toBe('No node can run the CPU model EPYC-Rome; EPYC-Rome-v2, EPYC-Rome-v4 are available')
  expect(unrunnable('EPYC-v3')).toBe('No node can run the CPU model EPYC-v3; EPYC is available')
  expect(unrunnable('Opteron_G3')).toBe('No node can run the CPU model Opteron_G3')
  for (const fine of ['', 'host-model', 'host-passthrough', 'EPYC']) expect(unrunnable(fine)).toBeNull()
})

it('has nothing to say before it knows a node', async () => {
  const { common, unrunnable } = await on()
  expect(common.value).toEqual([])
  expect(unrunnable('EPYC')).toBeNull()
})
