import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startApp } from '@/test/app'
import { calls, fail, never, type Answer } from '@/test/gateway'
import { discoveryWithout } from '@/test/fixtures/discovery'
import { dataSource, GIB, image, probed, storageProfile } from '@/test/fixtures/disks'
import { dataVolume as storedDataVolume, pvc, storageClass, usualObjects } from '@/test/fixtures/objects'
import {
  claimGibFor, dataSourceGib, dataVolume, dataVolumeSpec, exactGibFor, formatHint, gib, imageGib, imageNamespace, isArchive, nameFromUrl, progressOf, pvcGib, registryUrl,
  useDataSources, useImageProbe, useImages, useStorageClasses, useStorageProfiles, type DiskSource,
} from './helpers'

/** Run a composable as a component would, and end it with the test. */
let scope = effectScope()
beforeEach(() => void (scope = effectScope()))
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})
const use = <T>(composable: () => T) => scope.run(composable)!

describe('sizes', () => {
  it('writes GiB as a quantity', () => {
    expect([gib(20), gib(0.5), gib(1.0001)]).toEqual(['20Gi', '512Mi', '1025Mi'])
  })
  it('leaves room for an image file, and none when the size is exact', () => {
    expect([claimGibFor(1), claimGibFor(GIB), claimGibFor(10 * GIB)]).toEqual([1, 2, 11])
    expect([exactGibFor(1), exactGibFor(GIB), exactGibFor(GIB + 1)]).toEqual([1, 1, 2])
  })
  it('reads what a golden image needs from the claim behind it', async () => {
    await startApp({ objects: () => [pvc('fedora-current', { status: { capacity: { storage: '25Gi' } } }, 'images')] })
    await vi.waitFor(() => expect(dataSourceGib(dataSource('fedora'))).toBe(25))
    expect(dataSourceGib(dataSource('fedora', { pvc: { name: 'fedora-current' } }))).toBe(25)
    expect([dataSourceGib(dataSource('fedora', { snapshot: { name: 'x', namespace: 'images' } })), dataSourceGib(undefined)]).toEqual([0, 0])
  })
  it('knows an archive by its name', () => {
    expect(['https://images.example.com/a.OVA?v=2', 'a.ova.gz', 'nova.qcow2', 'https://images.example.com/x.ova/disk.vmdk'].map(isArchive)).toEqual([true, true, false, false])
  })
  it('reads a claim: what it got, else what it asked for', () => {
    expect(pvcGib(pvc('a', { status: { capacity: { storage: '1500Mi' } } }))).toBe(2)
    expect(pvcGib(pvc('a', { status: { capacity: null } }))).toBe(40)
    expect(pvcGib(null)).toBe(0)
  })
})

describe('names and formats from an address', () => {
  it.each([
    ['https://images.example.com/Debian_12-generic.amd64.qcow2.xz?x=1#y', 'debian-12-generic-amd64'],
    ['https://images.example.com/my%20image.iso', 'my-image'],
    ['https://images.example.com/50%-off.iso', '50-off'],
    ['https://images.example.com/', 'images-example-com'],
    ['', ''],
  ])('%s', (url, name) => expect(nameFromUrl(url)).toBe(name))

  it('never ends in a dash when it is cut short', () => {
    const name = nameFromUrl(`https://images.example.com/${'a'.repeat(49)}-bcd.iso`)
    expect(name).toBe('a'.repeat(49))
  })

  it.each([
    ['a.iso', /ISO image/], ['a.iso.xz', /xz-compressed/], ['a.vmdk', /VMDK/], ['a.qcow2.gz', /QEMU image \(gzip/], ['a.img', /QEMU/], ['a.vhd', /VHD/], ['a.vhdx', /VHDX/], ['a.raw', /raw disk/], ['a.ova', /VMDK/], ['a.gz', /compressed image/],
  ])('says what %s is', (file, hint) => expect(formatHint(`https://images.example.com/${file}`)).toMatch(hint))
  it('says nothing about what it does not know', () => expect(formatHint('https://images.example.com/a')).toBeNull())
})

describe('DataVolumes', () => {
  const spec = (source: DiskSource) => dataVolumeSpec({ name: 'a', sizeGib: 1, source })
  it('has a source of every kind', () => {
    expect(spec({ type: 'blank' }).source).toEqual({ blank: {} })
    expect(spec({ type: 'upload' }).source).toEqual({ upload: {} })
    expect(spec({ type: 'http', url: ' https://images.example.com/a.iso ' }).source).toEqual({ http: { url: 'https://images.example.com/a.iso' } })
    expect(spec({ type: 'registry', url: 'quay.io/containerdisks/debian' }).source).toEqual({ registry: { url: 'docker://quay.io/containerdisks/debian' } })
    expect(spec({ type: 'pvc', namespace: 'lab', name: 'b' }).source).toEqual({ pvc: { namespace: 'lab', name: 'b' } })
    expect(spec({ type: 'datasource', namespace: 'lab', name: 'b' }).sourceRef).toEqual({ kind: 'DataSource', namespace: 'lab', name: 'b' })
  })
  it('says where it came from, and what it is in the library', () => {
    const made = dataVolume({ name: 'a', namespace: 'lab', sizeGib: 1, source: { type: 'blank' }, imageType: 'iso', labels: { x: 'y' }, annotations: { p: 'q' }, storageClass: 'fast', accessMode: 'ReadWriteMany', volumeMode: 'Block' })
    expect(made.metadata).toEqual({ name: 'a', namespace: 'lab', labels: { x: 'y', 'kubevirt-webgui/image-type': 'iso' }, annotations: { p: 'q', 'kubevirt-webgui/source': 'blank' } })
    expect(made.spec.storage).toEqual({ resources: { requests: { storage: '1Gi' } }, storageClassName: 'fast', accessModes: ['ReadWriteMany'], volumeMode: 'Block' })
    expect(dataVolume({ name: 'a', sizeGib: 1, source: { type: 'blank' } }).metadata.labels).toEqual({})
  })
  it('keeps a scheme that is there', () => expect(registryUrl(' oci-archive://x ')).toBe('oci-archive://x'))
  it.each([['45.5%', 0.455], ['N/A', null], [undefined, null], ['soon', null]])('reads progress %s', (progress, value) => {
    expect(progressOf(storedDataVolume('a', { status: { phase: 'ImportInProgress', progress: progress ?? null } }))).toBe(value)
  })
  it('a finished import without a figure is done', () => expect(progressOf(storedDataVolume('a', { status: { progress: 'N/A' } }))).toBe(1))
})

describe('the library namespace', () => {
  it('is remembered by this browser', async () => {
    imageNamespace.value = 'lab'
    await nextTick()
    expect(localStorage.getItem('kve.images.namespace')).toBe('lab')
  })
  it('has a usual name, also where storage is not allowed', async () => {
    localStorage.clear()
    vi.resetModules()
    expect((await import('./helpers')).imageNamespace.value).toBe('kubevirt-images')
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    vi.resetModules()
    const { imageNamespace: fresh } = await import('./helpers')
    expect(fresh.value).toBe('kubevirt-images')
    fresh.value = 'lab'
    await nextTick()
    expect(write).toHaveBeenCalled()
    read.mockRestore()
    write.mockRestore()
  })
})

describe('storage classes', () => {
  it('come with the default first', async () => {
    await startApp({ objects: () => [storageClass('b'), storageClass('a'), storageClass('z', { metadata: { annotations: { 'storageclass.beta.kubernetes.io/is-default-class': 'true' } } }), storageClass('n', { metadata: { annotations: null } })] })
    const { classes, defaultClass, synced } = use(useStorageClasses)
    await vi.waitFor(() => expect(synced.value).toBe(true))
    expect(classes.value.map((c) => c.metadata.name)).toEqual(['z', 'a', 'b', 'n'])
    expect(defaultClass.value).toBe('z')
  })
  it('say what they can do, when CDI knows', async () => {
    await startApp({ objects: () => [storageProfile('fast', [{ accessModes: ['ReadWriteMany'], volumeMode: 'Block' }]), storageProfile('slow', [{ accessModes: ['ReadWriteOnce'], volumeMode: 'Filesystem' }]), storageProfile('odd', [])] })
    const { describe: say, profiles } = use(useStorageProfiles)
    await vi.waitFor(() => expect(profiles.value).toHaveLength(3))
    expect([say('fast'), say('slow'), say('odd'), say('none'), say(null)]).toEqual(['Block · ReadWriteMany (live-migratable)', 'Filesystem · ReadWriteOnce', null, null, null])
  })
  it('say nothing on a cluster without CDI', async () => {
    await startApp({ gateway: { 'cluster.discovery': () => discoveryWithout('cdi.kubevirt.io') } })
    expect(use(useStorageProfiles).describe('fast')).toBeNull()
  })
})

describe('the image library', () => {
  const objects = () => [...usualObjects(), ...image('debian', 'disk'), ...image('installer', 'iso'), dataSource('fedora')]

  it('lists ISO images and disks apart', async () => {
    await startApp({ objects })
    const { images, isos, disks } = use(useImages)
    const { sources } = use(useDataSources)
    await vi.waitFor(() => expect(images.value).toHaveLength(2))
    expect(isos.value.map((d) => d.metadata.name)).toEqual(['installer'])
    expect(disks.value.map((d) => d.metadata.name)).toEqual(['debian'])
    await vi.waitFor(() => expect(sources.value).toHaveLength(1))
    await vi.waitFor(() => expect(imageGib(images.value[0])).toBe(3))
  })

  it('is not "empty" while it is still asking what it may see', async () => {
    await startApp({ objects, gateway: { 'access.review': never } })
    const { synced } = use(useImages)
    const golden = use(useDataSources)
    await nextTick()
    expect([synced.value, golden.synced.value]).toEqual([false, false])
  })

  it('has nothing to wait for without CDI', async () => {
    await startApp({ objects, gateway: { 'cluster.discovery': () => discoveryWithout('cdi.kubevirt.io') } })
    expect(use(useImages).synced.value).toBe(true)
    expect(use(useDataSources).synced.value).toBe(true)
  })

  it('looks in each reachable namespace when it may not look everywhere', async () => {
    await startApp({ objects, denied: ['list datavolumes', 'list datasources'], gateway: { 'watch datavolumes': ({ params, emit }) => emit({ type: 'SYNC', items: params.namespace === 'lab' ? image('mine', 'iso', '1Gi', {}, 'lab').slice(0, 1) : [] }), 'watch datasources': ({ emit }) => emit({ type: 'SYNC', items: [] }) } })
    const { images } = use(useImages)
    use(useDataSources)
    await vi.waitFor(() => expect(images.value.map((d) => d.metadata.name)).toEqual(['mine']))
  })

  it('can be asked for again after it failed', async () => {
    let refuse = true
    const answer = (items: () => unknown[]): Answer => ({ emit, end }) => (refuse ? end({ code: 'Unavailable', status: 503, message: 'try later' }) : emit({ type: 'SYNC', items: items() }))
    await startApp({ objects, gateway: { 'watch datavolumes': answer(() => image('debian', 'disk').slice(0, 1)), 'watch datasources': answer(() => [dataSource('fedora')]) } })
    const library = use(useImages)
    const golden = use(useDataSources)
    await vi.waitFor(() => expect([library.error.value?.message, golden.error.value?.message]).toEqual(['try later', 'try later']))
    refuse = false
    library.retry()
    golden.retry()
    await vi.waitFor(() => expect([library.images.value.length, golden.sources.value.length]).toEqual([1, 1]))
  })

  it('sizes an image without a claim by what it asks for', async () => {
    await startApp()
    expect(imageGib(storedDataVolume('x', { spec: { storage: { resources: { requests: { storage: '2500Mi' } } } } }))).toBe(3)
    expect(imageGib(storedDataVolume('x', { spec: { storage: null, pvc: { resources: { requests: { storage: '4Gi' } } } } }))).toBe(4)
    expect(imageGib(storedDataVolume('x', { spec: null }))).toBe(0)
  })
})

describe('reading an image before it is downloaded', () => {
  const start = async (gateway: Record<string, Answer>) => {
    await startApp({ gateway })
    vi.useFakeTimers()
    const url = ref('')
    return { url, ...use(() => useImageProbe(url)) }
  }

  it('waits for the typing to stop, then reads it once', async () => {
    const { url, probe, probing } = await start({ 'datavolume.probe': probed('qcow2', 400, 2 * GIB) })
    url.value = 'https://images.example.com/a'
    await vi.advanceTimersByTimeAsync(300)
    url.value = 'https://images.example.com/a.qcow2'
    await vi.advanceTimersByTimeAsync(650)
    expect(calls('datavolume.probe')).toEqual([{ url: 'https://images.example.com/a.qcow2' }])
    expect(probe.value).toEqual({ format: 'qcow2', fileSize: 400, virtualSize: 2 * GIB })
    expect(probing.value).toBe(false)
  })

  it('says why it could not', async () => {
    const { url, probe, failure } = await start({ 'datavolume.probe': fail(502, 'ProbeFailed', 'the server answered 404') })
    url.value = 'https://images.example.com/gone.iso'
    await vi.advanceTimersByTimeAsync(650)
    expect([probe.value, failure.value]).toEqual([null, 'the server answered 404'])
  })

  it('never puts the answer for one address on another', async () => {
    const answers: Array<(value: unknown) => void> = []
    const { url, probe, probing } = await start({ 'datavolume.probe': () => new Promise((resolve) => answers.push(resolve)) })
    url.value = 'https://images.example.com/first.iso'
    await vi.advanceTimersByTimeAsync(650)
    expect(probing.value).toBe(true)
    url.value = 'ftp://elsewhere.example.com/second.iso'
    await nextTick()
    expect(probing.value).toBe(false)
    answers[0]({ format: 'iso', fileSize: 1, virtualSize: 1 })
    await vi.advanceTimersByTimeAsync(50)
    expect(probe.value).toBeNull()
  })

  it('never puts the failure of one address on another', async () => {
    let refuse = (_: unknown) => {}
    const { url, failure } = await start({ 'datavolume.probe': () => new Promise((_, reject) => (refuse = reject)) })
    url.value = 'https://images.example.com/first.iso'
    await vi.advanceTimersByTimeAsync(650)
    url.value = ''
    await nextTick()
    refuse({ status: 404, code: 'NotFound', message: 'gone' })
    await vi.advanceTimersByTimeAsync(50)
    expect(failure.value).toBeNull()
  })

  it('asks nothing once the form is gone', async () => {
    const { url } = await start({ 'datavolume.probe': probed('iso', 1, 1) })
    url.value = 'https://images.example.com/a.iso'
    await nextTick()
    scope.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls('datavolume.probe')).toEqual([])
  })
})
