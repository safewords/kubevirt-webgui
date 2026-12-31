import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { startApp } from '@/test/app'
import { calls } from '@/test/gateway'
import { kubevirt } from '@/test/fixtures/objects'
import { explainGateError, SNAPSHOT_GATE_OFF, useFeatureGate } from './featureGates'

let scope: ReturnType<typeof effectScope>
const snapshot = async (options: Parameters<typeof startApp>[0]) => {
  await startApp(options)
  scope = effectScope()
  return scope.run(() => useFeatureGate('Snapshot'))!
}
const withGates = (developerConfiguration: object | null) => () => [kubevirt({ spec: { configuration: { developerConfiguration } } })]
afterEach(() => scope.stop())

it('knows whether a gate is open', async () => {
  const open = await snapshot({ objects: withGates({ featureGates: ['Snapshot'] }) })
  expect(open.value).toBeNull()
  await vi.waitFor(() => expect(open.value).toBe(true))
  scope.stop()
  for (const configuration of [{ featureGates: ['Other'] }, null]) {
    const shut = await snapshot({ objects: withGates(configuration) })
    await vi.waitFor(() => expect(shut.value).toBe(false))
    scope.stop()
  }
})

it('does not claim to know when it may not look, or finds nothing', async () => {
  const denied = await snapshot({ denied: ['list kubevirts'] })
  await vi.waitFor(() => expect(calls('access.review')).not.toEqual([]))
  await new Promise((done) => setTimeout(done, 50))
  expect(denied.value).toBeNull()
  scope.stop()
  const none = await snapshot({ objects: () => [] })
  await new Promise((done) => setTimeout(done, 50))
  expect(none.value).toBeNull()
})

it('says what to do about a gate that is shut', () => {
  expect(explainGateError('admission webhook denied the request: Snapshot feature gate not enabled')).toBe(SNAPSHOT_GATE_OFF)
  expect(explainGateError('no such VM')).toBe('no such VM')
})
