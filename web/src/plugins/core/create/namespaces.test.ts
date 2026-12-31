import { beforeEach, expect, it } from 'vitest'
import { startApp } from '@/test/app'
import { calls, fail } from '@/test/gateway'
import { useCluster } from '@/stores/cluster'
import { ensureNamespace, isNewNamespace } from './namespaces'

beforeEach(() => startApp())

it('knows a namespace that is not there yet', () => {
  expect(['lab', 'greenhouse', 'Not a name', ''].map(isNewNamespace)).toEqual([false, true, false, false])
})

it('makes a namespace once', async () => {
  expect(await ensureNamespace('lab')).toBe(false)
  expect(calls('resource.create')).toEqual([])
  expect(await ensureNamespace('greenhouse')).toBe(true)
  expect(useCluster().namespaceNames).toContain('greenhouse')
  expect(await ensureNamespace('greenhouse')).toBe(false)
  expect(calls('resource.create')).toHaveLength(1)
})

it('is content when someone else made it a moment ago', async () => {
  await startApp({ gateway: { 'resource.create': fail(409, 'AlreadyExists', 'namespaces "greenhouse" already exists') } })
  expect(await ensureNamespace('greenhouse')).toBe(false)
})

it('says so when it may not', async () => {
  await startApp({ denied: ['create namespaces'] })
  await expect(ensureNamespace('greenhouse')).rejects.toMatchObject({ status: 403 })
})

it('lets the next step decide for someone who cannot list namespaces', async () => {
  await startApp({ denied: ['create namespaces', 'list namespaces'] })
  expect(isNewNamespace('greenhouse')).toBe(false)
  expect(await ensureNamespace('greenhouse')).toBe(false)
})

it('has made it even when the list cannot be read again', async () => {
  let reads = 0
  await startApp({ gateway: { 'cluster.namespaces': () => { if (reads++) throw { status: 503, code: 'Unavailable', message: 'later' }; return { canList: true, namespaces: [] } } } })
  expect(await ensureNamespace('greenhouse')).toBe(true)
})
