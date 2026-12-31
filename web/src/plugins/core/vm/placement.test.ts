import { describe, expect, it } from 'vitest'
import { dataVolume, NAMESPACE, node, pvc, storageClass, vm } from '@/test/fixtures/objects'
import { affinityAllows, cephOnly, hasHostPin, HOST, hostPins, isSoft, placementPatch, SOFT_ANNOTATION, soften, STRICT_ANNOTATION, strictPlacement, type Placement } from './placement'

const REQUIRED = 'requiredDuringSchedulingIgnoredDuringExecution'
const PREFERRED = 'preferredDuringSchedulingIgnoredDuringExecution'
const on = (...hosts: string[]) => ({ key: HOST, operator: 'In', values: hosts })
const zone = { key: 'zone', operator: 'In', values: ['a'] }
const required = (...terms: any[]) => ({ [REQUIRED]: { nodeSelectorTerms: terms } })
const preferring = (...expressions: any[]) => ({ weight: 100, preference: { matchExpressions: expressions } })
const app = (spec: object, annotations: object = {}) => vm('app', { metadata: { annotations }, spec: { template: { spec } } })

describe('what a VM is placed by', () => {
  it('is its selector and node affinity', () => {
    expect(strictPlacement(app({ nodeSelector: { zone: 'a' }, affinity: { nodeAffinity: required({ matchExpressions: [zone] }), podAffinity: {} } }))).toEqual({ nodeSelector: { zone: 'a' }, nodeAffinity: required({ matchExpressions: [zone] }) })
    expect(strictPlacement(null)).toEqual({ nodeSelector: null, nodeAffinity: null })
  })

  it('is the saved strict placement while it is soft, unless that is damaged', () => {
    const soft = { [SOFT_ANNOTATION]: 'true', [STRICT_ANNOTATION]: JSON.stringify({ nodeSelector: { [HOST]: 'heron' } }) }
    expect(strictPlacement(app({}, soft))).toEqual({ nodeSelector: { [HOST]: 'heron' }, nodeAffinity: null })
    expect(strictPlacement(app({}, { ...soft, [STRICT_ANNOTATION]: JSON.stringify({ nodeAffinity: {} }) }))).toEqual({ nodeSelector: null, nodeAffinity: {} })
    expect(strictPlacement(app({ nodeSelector: { zone: 'a' } }, { ...soft, [STRICT_ANNOTATION]: '{' }))).toEqual({ nodeSelector: { zone: 'a' }, nodeAffinity: null })
    expect([isSoft(app({}, soft)), isSoft(app({})), isSoft(undefined)]).toEqual([true, false, false])
  })
})

describe('softening', () => {
  it('turns every hostname pin into a preference and keeps every other rule', () => {
    const strict: Placement = {
      nodeSelector: { [HOST]: 'heron', zone: 'a' },
      nodeAffinity: { ...required({ matchExpressions: [on('kestrel'), zone] }), [PREFERRED]: [{ weight: 1, preference: {} }] },
    }
    expect(soften(strict)).toEqual({
      nodeSelector: { zone: 'a' },
      nodeAffinity: { ...required({ matchExpressions: [zone] }), [PREFERRED]: [{ weight: 1, preference: {} }, preferring(on('heron')), preferring(on('kestrel'))] },
    })
  })

  it('frees a VM one of whose alternatives was only a pin', () => {
    expect(soften({ nodeSelector: null, nodeAffinity: required({ matchExpressions: [on('heron')] }, { matchExpressions: [zone] }) })).toEqual({ nodeSelector: null, nodeAffinity: { [PREFERRED]: [preferring(on('heron'))] } })
    const fields = { matchFields: [{ key: 'metadata.name' }] }
    expect(soften({ nodeSelector: null, nodeAffinity: required(fields) })).toEqual({ nodeSelector: null, nodeAffinity: required({ ...fields, matchExpressions: [] }) })
    expect(soften({ nodeSelector: null, nodeAffinity: null })).toEqual({ nodeSelector: null, nodeAffinity: null })
  })
})

it('finds hostname pins wherever they are', () => {
  const pins = required({ matchExpressions: [on('heron', 'kestrel'), zone, { ...on('plover'), operator: 'NotIn' }, { key: HOST, operator: 'In' }] }, {}, { matchExpressions: [on('heron')] })
  expect(hostPins({ nodeSelector: null, nodeAffinity: pins })).toEqual(['heron', 'kestrel'])
  const placements: Placement[] = [{ nodeSelector: { [HOST]: 'heron' }, nodeAffinity: null }, { nodeSelector: { zone: 'a' }, nodeAffinity: pins }, { nodeSelector: null, nodeAffinity: null }]
  expect(placements.map(hasHostPin)).toEqual([true, true, false])
})

describe('the patch', () => {
  const spec = (patch: any) => patch.spec.template.spec

  it('leaves nothing behind of a placement that is taken away', () => {
    expect(spec(placementPatch(app({}), { nodeSelector: null, nodeAffinity: null }, false))).toEqual({ nodeSelector: null, affinity: null })
    const pinned = app({ nodeSelector: { [HOST]: 'heron' }, affinity: { nodeAffinity: required({}), podAffinity: {} } })
    expect(spec(placementPatch(pinned, { nodeSelector: null, nodeAffinity: null }, false))).toEqual({ nodeSelector: null, affinity: { nodeAffinity: null } })
    expect(spec(placementPatch(pinned, { nodeSelector: { zone: 'a' }, nodeAffinity: null }, false)).nodeSelector).toEqual({ [HOST]: null, zone: 'a' })
  })

  it('keeps the strict placement beside a soft one', () => {
    const strict = { nodeSelector: { [HOST]: 'heron' }, nodeAffinity: null }
    const patch = placementPatch(app({ nodeSelector: strict.nodeSelector }), strict, true)
    expect(patch.metadata.annotations).toEqual({ [SOFT_ANNOTATION]: 'true', [STRICT_ANNOTATION]: JSON.stringify(strict) })
    expect(spec(patch)).toEqual({ nodeSelector: null, affinity: { nodeAffinity: { [PREFERRED]: [preferring(on('heron'))] } } })
    expect(placementPatch(vm('bare', { spec: { template: null } }), strict, false).metadata.annotations).toEqual({ [SOFT_ANNOTATION]: null, [STRICT_ANNOTATION]: null })
  })
})

describe('disks every node can reach', () => {
  const classes = [storageClass('fast'), storageClass('rook', { provisioner: 'ceph.rook.io/block' }), storageClass('local', { provisioner: 'rancher.io/local-path' })]
  const disk = (volume: object, templates?: any[]) => vm('app', { spec: { dataVolumeTemplates: templates, template: { spec: { volumes: [{ name: 'data', ...volume }] } } } })
  const claim = { persistentVolumeClaim: { claimName: 'data' } }
  const state = (storageClassName?: string, namespace = NAMESPACE) => pvc('app-state', { metadata: { labels: { 'persistent-state-for': 'app' } }, spec: { storageClassName: storageClassName ?? null } }, namespace)
  const reason = (...args: Parameters<typeof cephOnly>) => (cephOnly(...args) as { reason?: string }).reason ?? 'ok'

  it.each([
    ['a Ceph class', disk(claim), [pvc('data')], 'ok'],
    ['one still to be created', disk({ dataVolume: { name: 'data' } }, [{ metadata: { name: 'data' }, spec: { storage: { storageClassName: 'rook' } } }]), [], 'ok'],
    ['one still to be created, the older way', disk({ dataVolume: { name: 'data' } }, [{ metadata: { name: 'data' }, spec: { pvc: { storageClassName: 'rook' } } }]), [], 'ok'],
    ['nothing on disk', disk({ containerDisk: {} }), [], 'ok'],
    ['another class', disk(claim), [pvc('data', { spec: { storageClassName: 'local' } })], 'disk data is on local (rancher.io/local-path), which only some nodes can reach'],
    ['a class that is gone', disk(claim), [pvc('data', { spec: { storageClassName: 'gone' } })], 'disk data is on gone, which only some nodes can reach'],
    ['a claim not seen', disk(claim), [], 'the storage class of disk data (data) is not known yet'],
    ['a file on the node', disk({ hostDisk: { path: '/a' } }), [], 'disk data is not on a volume claim (hostDisk)'],
    ['its TPM on Ceph', disk(claim), [pvc('data'), state('fast')], 'ok'],
    ['its TPM elsewhere', disk(claim), [pvc('data'), state('local')], 'its persistent TPM/EFI state (app-state) is on local (rancher.io/local-path), which only some nodes can reach'],
    ['its TPM on no class', disk(claim), [pvc('data'), state()], 'its persistent TPM/EFI state (app-state) is on an unknown class, which only some nodes can reach'],
    ["another namespace's TPM", disk(claim), [pvc('data'), state('local', 'lab')], 'ok'],
  ])('%s', (_, machine, pvcs, expected) => expect(reason(machine, [...pvcs, dataVolume('unrelated')], classes)).toBe(expected))

  it('cannot tell for a VM without disks', () => {
    expect(reason(vm('app', { spec: { template: { spec: { volumes: null } } } }), [], [])).toBe('the VM has no disks to check')
    expect(reason(null, [], [])).toBe('the VM has no disks to check')
  })
})

describe('a node the affinity allows', () => {
  const heron = node('heron', { metadata: { labels: { zone: 'a', slots: '4' } } })
  const rule = (operator: string, ...values: string[]) => ({ key: 'zone', operator, values })

  it.each([
    [rule('In', 'a', 'b'), true],
    [rule('In', 'b'), false],
    [{ key: 'rack', operator: 'In', values: ['a'] }, false],
    [rule('NotIn', 'b'), true],
    [rule('NotIn', 'a'), false],
    [{ key: 'rack', operator: 'NotIn', values: ['a'] }, true],
    [{ key: 'zone', operator: 'Exists' }, true],
    [{ key: 'rack', operator: 'Exists' }, false],
    [{ key: 'rack', operator: 'DoesNotExist' }, true],
    [{ key: 'slots', operator: 'Gt', values: ['3'] }, true],
    [{ key: 'slots', operator: 'Lt', values: ['3'] }, false],
  ])('%o', (expression, allowed) => expect(affinityAllows(required({ matchExpressions: [expression] }), heron)).toBe(allowed))

  it('needs one whole alternative, and any node will do without rules', () => {
    expect(affinityAllows(null, heron)).toBe(true)
    expect(affinityAllows(required({}), heron)).toBe(false)
    expect(affinityAllows(required({ matchFields: [{ key: 'metadata.name', operator: 'In', values: ['heron'] }] }), heron)).toBe(true)
    expect(affinityAllows(required({ matchExpressions: [rule('In', 'a'), rule('NotIn', 'a')] }, { matchExpressions: [rule('In', 'b')] }), heron)).toBe(false)
    expect(affinityAllows(required({ matchExpressions: [rule('Exists')] }), node('bare', { metadata: { labels: null } }))).toBe(false)
  })
})
