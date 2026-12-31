import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registry, syncPlugins } from '@/plugins/registry'
import { dialogState } from '@/services/dialogs'
import { startApp } from '@/test/app'
import { NAMESPACE } from '@/test/fixtures/objects'
import { usbObjects } from '@/test/fixtures/usb'
import { calls } from '@/test/gateway'
import { contextOf } from '@/test/story'
import AttachUsbDialog from './AttachUsbDialog.vue'
import { useUsb } from './store'

const mine = () => registry.panels.filter((p) => p.id === 'usb').map((p) => [p.kind, p.title])
const attach = () => registry.actions.find((a) => a.id === 'attach-usb')!
const devices = () => calls('watch').filter((c) => c.resource === 'usbdevices').length

describe('the atomic-usb plugin', () => {
  beforeEach(() => startApp({ objects: usbObjects }))

  it('adds its screens, and an action on a VM', () => {
    expect(mine()).toEqual([['vm', 'USB Devices'], ['datacenter', 'USB Devices'], ['node', 'USB']])
    const vm = contextOf({ kind: 'vm', name: 'web-1', namespace: NAMESPACE })
    expect(attach().visible!(vm)).toBe(true)
    // An instance without a definition has nothing to attach to for good.
    expect(attach().visible!({ ...vm, object: null })).toBe(false)
    expect(attach().access!(vm)).toEqual({ verb: 'create', group: 'atomicusb.safewords.io', resource: 'usbdeviceclaims', namespace: NAMESPACE })
    void attach().run(vm)
    expect(dialogState.stack).toMatchObject([{ component: AttachUsbDialog, props: { namespace: NAMESPACE, vm: 'web-1' } }])
  })

  it('goes when its resources are uninstalled, and starts afresh when they are back', async () => {
    const gone = (spec: string) => !spec.startsWith('atomicusb.')
    // Never opened: there is nothing to stop.
    syncPlugins(gone)
    expect(mine()).toEqual([])
    expect(attach()).toBeUndefined()

    syncPlugins(() => true)
    expect(mine()).toHaveLength(3)
    const count = () => useUsb().devices.length
    await vi.waitFor(() => expect(count()).toBeGreaterThan(0))
    const before = count()
    const asked = devices()

    vi.useFakeTimers()
    syncPlugins(gone)
    await vi.advanceTimersByTimeAsync(31_000)
    vi.useRealTimers()
    syncPlugins(() => true)
    await vi.waitFor(() => expect(count()).toBe(before))
    expect(devices()).toBe(asked + 1)
  })
})
