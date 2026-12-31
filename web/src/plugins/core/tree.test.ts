import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { gateway } from '@/api/gateway'
import type { KObject } from '@/api/types'
import { registry, type TreeNode } from '@/plugins/registry'
import { startApp, type AppOptions } from '@/test/app'
import { condition, dataVolume, namespace, node, pvc, stoppedVm, usualObjects, vm, vmi } from '@/test/fixtures/objects'
import { gatewaySettled, theCluster } from '@/test/gateway'
import { useInventory } from './inventory'

/** The tree as text: `  label [badge] hint`. */
const outline = (nodes: TreeNode[], depth = 0): string[] =>
  nodes.flatMap((n) => [`${'  '.repeat(depth)}${n.label}${n.badge ? ` [${n.badge}]` : ''}${n.hint ? ` (${n.hint})` : ''}`, ...outline(n.children ?? [], depth + 1)])
const build = (id: string) => registry.treeViews.find((v) => v.id === id)!.build()
const flat = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((n) => [n, ...flat(n.children ?? [])])

async function start(options: AppOptions = {}) {
  await startApp(options)
  const inventory = useInventory()
  await gatewaySettled()
  return inventory
}
/** A claim that no machine and no import made. */
const APP = { metadata: { ownerReferences: [], labels: { app: 'a-website' } } }
const cluster = (...objects: KObject[]) => ({ objects: () => objects })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('Server View: each machine under its node, the rest under Not running', async () => {
  await start()
  expect(outline(build('server'))).toEqual([
    'Datacenter',
    '  heron',
    '    web-1 [running] (virtual-machines)',
    '  kestrel',
    '    database [running] (virtual-machines)',
    '    windows-lab [paused] (lab)',
    '  plover [warning] (maintenance)',
    '  Not running (2)',
    '    build-runner (virtual-machines)',
    '    gpu-trial [error] (lab)',
  ])
})

it('Server View: a machine without a VM is there too, wherever it is', async () => {
  await start(cluster(node('heron', { status: { conditions: [condition('Ready', 'False')] } }), vmi('bare-1', { status: { nodeName: 'heron' } }), vmi('bare-2', { status: { nodeName: 'heron' } }), vmi('bare-3', { status: { nodeName: null, phase: 'Scheduling' } })))
  expect(outline(build('server'))).toEqual([
    'Datacenter',
    '  heron [error]',
    '    bare-1 [running] (virtual-machines · VMI)',
    '    bare-2 [running] (virtual-machines · VMI)',
    '  Not running (1)',
    '    bare-3 [pending] (virtual-machines · VMI)',
  ])
})

it('Server View: names the nodes the user may not list', async () => {
  await start({ denied: ['list nodes'] })
  const tree = build('server')
  expect(outline(tree).filter((line) => /^ {2}\S/.test(line))).toEqual(['  kestrel', '  heron', '  Not running (2)'])
  expect(tree[0].children![0].to).toEqual({ kind: 'node', name: 'kestrel' })
})

it('Namespace View: machines and their disks, not other claims', async () => {
  await start({ objects: () => [...usualObjects(), vmi('bare'), pvc('of-an-app', APP, 'lab'), pvc('imported', { metadata: { ownerReferences: [], labels: { app: 'containerized-data-importer' } } }, 'lab')] })
  expect(outline(build('namespace'))).toEqual([
    'Datacenter',
    '  lab (2)',
    '    gpu-trial [error]',
    '    windows-lab [paused]',
    '    Disks (3)',
    '      gpu-trial-root (40Gi)',
    '      imported (40Gi)',
    '      windows-lab-root (40Gi)',
    '  virtual-machines (4)',
    '    build-runner',
    '    database [running]',
    '    web-1 [running]',
    '    bare [running] (virtual-machines · VMI)',
    '    Disks (3)',
    '      build-runner-root (40Gi)',
    '      database-root (40Gi)',
    '      web-1-root (40Gi)',
  ])
})

it('Namespace View: shows the namespaces someone added by hand, who may not list them', async () => {
  await start({ denied: ['list namespaces'], ui: { extraNamespaces: ['lab', 'team-a'] } })
  const names = (id: string) => flat(build(id)).filter((n) => n.to?.kind === 'namespace').map((n) => n.label)
  expect(names('namespace')).toEqual(['lab', 'team-a', 'virtual-machines'])
  expect(names('type')).toEqual(['lab', 'team-a', 'virtual-machines'])
})

it('Type View: the same machines and disks, by what they are', async () => {
  await start(
    cluster(
      namespace('lab'),
      node('heron'),
      vm('web-1'),
      vmi('web-1'),
      vmi('bare'),
      pvc('imported', { metadata: { ownerReferences: [], labels: { app: 'containerized-data-importer' } }, status: { phase: 'Pending' } }),
      pvc('owned', { metadata: { ownerReferences: [{ apiVersion: 'cdi.kubevirt.io/v1beta1', kind: 'DataVolume', name: 'gone', uid: 'x' }], labels: { app: null } }, status: { phase: 'Lost' } }),
      pvc('of-an-app', APP),
    ),
  )
  expect(outline(build('type'))).toEqual([
    'Datacenter',
    '  Virtual Machines (2)',
    '    web-1 [running] (virtual-machines)',
    '    bare [running] (virtual-machines · VMI)',
    '  Nodes (1)',
    '    heron',
    '  Disks (2)',
    '    imported [pending] (virtual-machines)',
    '    owned [error] (virtual-machines)',
    '  Namespaces (1)',
    '    lab',
  ])
})

it('Tag View: a machine under each of its tags', async () => {
  await start(
    cluster(
      vm('web-1', { metadata: { labels: { 'tags.kubevirt-webgui/web': '', 'tags.kubevirt-webgui/production': '' } } }),
      vm('database', { metadata: { labels: { 'tags.kubevirt-webgui/production': '' } } }),
      stoppedVm('build-runner'),
    ),
  )
  const tree = build('tag')
  expect(outline(tree)).toEqual([
    'Datacenter',
    '  production (2)',
    '    database [running] (virtual-machines)',
    '    web-1 [running] (virtual-machines)',
    '  web (1)',
    '    web-1 [running] (virtual-machines)',
    '  No tags (1)',
    '    build-runner (virtual-machines)',
  ])
  const keys = flat(tree).map((n) => n.key)
  expect(new Set(keys).size).toBe(keys.length)
})

it('shows what a machine is doing', async () => {
  const doing = (name: string, status: object, instance?: object) => [vm(name, { status }), ...(instance ? [vmi(name, { status: instance })] : [])]
  await start(cluster(...doing('starting', { printableStatus: 'Starting', ready: false }, { phase: 'Scheduling' }), ...doing('moving', { printableStatus: 'Migrating' }, { migrationState: { startTimestamp: '2026-01-01T00:00:00Z', completed: false } })))
  expect(flat(build('type')).filter((n) => n.to?.kind === 'vm').map((n) => [n.label, n.badge])).toEqual([['moving', 'migrating'], ['starting', 'pending']])
})

it('without any tag there is no heading for those without', async () => {
  await start(cluster(vm('web-1', { metadata: { labels: { 'tags.kubevirt-webgui/web': '' } } })))
  expect(outline(build('tag')).join()).not.toContain('No tags')
})

it('the inventory follows the cluster', async () => {
  const inventory = await start()
  expect([inventory.nodes, inventory.vms, inventory.dataVolumes, inventory.migrations].map((list) => list.length)).toEqual([3, 5, 5, 0])
  expect(inventory.dataVolumeFor(inventory.pvcs[0])?.metadata.name).toBe('build-runner-root')
  theCluster().create({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachines', namespace: 'lab' }, stoppedVm('new', {}, 'lab'))
  await gatewaySettled()
  expect(inventory.vms.map((v) => v.metadata.name)).toContain('new')
})

it('without cluster-wide rights the inventory is one watch for each namespace', async () => {
  const subscribe = vi.spyOn(gateway, 'subscribe')
  await start({ denied: ['list virtualmachines', 'list namespaces'], ui: { extraNamespaces: ['lab'] } })
  const watched = subscribe.mock.calls.map(([, params]) => params as { resource: string; namespace?: string }).filter((p) => p.resource === 'virtualmachines')
  expect(watched.map((p) => p.namespace)).toEqual(['lab', 'virtual-machines'])
})

it('watches nothing the cluster does not serve', async () => {
  const subscribe = vi.spyOn(gateway, 'subscribe')
  await start({ gateway: { 'cluster.discovery': () => ({ serverVersion: { gitVersion: 'v1.36.2' }, kubevirtVersion: null, groups: [], resources: {} }) } })
  expect(subscribe.mock.calls.map(([, params]) => (params as { resource?: string }).resource).sort()).toEqual(['nodes', 'persistentvolumeclaims'])
  expect(outline(build('server'))[0]).toBe('Datacenter')
})

it('a disk is just its claim without CDI, and one with its DataVolume with it', async () => {
  const related = () => registry.kinds.disk.related!({ name: 'root', namespace: 'lab' }).dataVolume
  await start(cluster(dataVolume('root')))
  expect(related()).toMatchObject({ resource: 'datavolumes', name: 'root', namespace: 'lab' })
  await start({ gateway: { 'cluster.discovery': () => ({ serverVersion: { gitVersion: 'v1.36.2' }, kubevirtVersion: null, groups: [], resources: {} }) } })
  expect(related()).toBeNull()
})

it('each kind says what is on screen', async () => {
  await start()
  const heading = (kind: string, related: Record<string, KObject | null> = {}) => registry.kinds[kind].heading!({ kind, name: 'x', namespace: 'lab', object: null, synced: true, related })
  expect(['datacenter', 'node', 'namespace', 'disk', 'vm'].map((kind) => heading(kind))).toEqual(['Datacenter', "Node 'x'", "Namespace 'x'", 'Disk x (lab)', 'Virtual Machine x (lab)'])
  expect(heading('vm', { vmi: vmi('x') })).toBe("Virtual Machine x (lab) on node 'heron'")
  expect(['node', 'namespace', 'vm', 'disk'].map((kind) => registry.kinds[kind].resource!({ name: 'x', namespace: 'lab' })?.resource)).toEqual(['nodes', 'namespaces', 'virtualmachines', 'persistentvolumeclaims'])
  expect(registry.kinds.vm.related!({ name: 'x', namespace: 'lab' }).vmi?.resource).toBe('virtualmachineinstances')
})
