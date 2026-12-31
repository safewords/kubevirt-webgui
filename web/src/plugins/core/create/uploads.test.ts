import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sockets } from '../../../../.storybook/kit/mockSocket.js'
import { startApp } from '@/test/app'
import { calls, fail, finishTask, startTask } from '@/test/gateway'
import { TICKET, uploadBegun } from '@/test/fixtures/disks'
import { toastState } from '@/services/dialogs'
import { useTasks } from '@/stores/tasks'
import { cancelUpload, dismissUpload, startUpload, uploads, type UploadJob } from './uploads'

const target = { namespace: 'images', name: 'installer' }
const file = (content = 'abcdefgh') => new File([content], 'installer.iso')
const socket = () => sockets.at(-1)!
const text = (sent: unknown) => new TextDecoder().decode(sent as ArrayBuffer)

beforeEach(async () => {
  uploads.jobs.splice(0)
  await startApp({ gateway: { 'upload.begin': uploadBegun } })
  useTasks().start()
})

/** An upload whose server is ready for chunks of four bytes. */
async function ready(of = file()): Promise<UploadJob> {
  const job = await startUpload(of, target)
  socket().receive({ status: 'preparing' })
  socket().receive({ ready: true, chunkSize: 4 })
  return job
}
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('an upload', () => {
  it('sends the file piece by piece, each after the one before has arrived', async () => {
    const job = await startUpload(file(), { ...target, imageType: 'iso', storageClass: 'fast', diskSize: '4Gi' })
    expect(calls('upload.begin')).toEqual([{ ...target, size: 8, imageType: 'iso', storageClass: 'fast', diskSize: '4Gi', fileName: 'installer.iso' }])
    expect(new URL(socket().url).pathname).toBe(`/ws/upload/${TICKET}`)
    expect(job.status).toBe('preparing')
    expect(leaving()).toBe(true)

    socket().receive('not JSON')
    socket().receive({ ready: true, chunkSize: 4 })
    await vi.waitFor(() => expect(socket().sent.map(text)).toEqual(['abcd']))
    socket().receive({ ack: 4 })
    await vi.waitFor(() => expect(socket().sent.map(text)).toEqual(['abcd', 'efgh']))
    expect(job.sent).toBe(4)
    expect(job.rate).toBeGreaterThan(0)
    socket().receive({ ack: 8 })
    socket().receive({ done: true })
    await vi.waitFor(() => expect(job.status).toBe('processing'))
    expect(leaving()).toBe(false)
    socket().close()
    finishTask(job.task!)
    await vi.waitFor(() => expect(job.status).toBe('done'))
    expect(toastState.toasts.at(-1)).toMatchObject({ kind: 'success', title: 'Uploaded installer.iso' })

    dismissUpload(job)
    dismissUpload(job)
    expect(uploads.jobs).toEqual([])
  })

  it('takes four MiB at a time when the server does not say', async () => {
    const job = await startUpload(file(), target)
    socket().receive({ ready: true })
    await vi.waitFor(() => expect(socket().sent.map(text)).toEqual(['abcdefgh']))
    expect(job.status).toBe('uploading')
  })

  it('that the server refuses says why, and the caller too', async () => {
    await startApp({ gateway: { 'upload.begin': fail(403, 'Forbidden', 'you may not create DataVolumes here') } })
    await expect(startUpload(file(), target)).rejects.toMatchObject({ status: 403 })
    expect(uploads.jobs[0]).toMatchObject({ status: 'error', error: 'you may not create DataVolumes here' })
  })

  it.each([
    ['the server gives up', () => socket().receive({ error: 'no space left on the volume' }), 'no space left on the volume'],
    ['the connection drops', () => socket().drop(), 'the upload connection closed'],
    ['the server hangs up with a reason', () => socket().close(1011, 'the ticket has expired'), 'the ticket has expired'],
  ])('fails when %s', async (_, happen, message) => {
    const job = await ready()
    await vi.waitFor(() => expect(socket().sent).toHaveLength(1))
    happen()
    socket().close()
    await vi.waitFor(() => expect(job).toMatchObject({ status: 'error', error: message }))
    expect(toastState.toasts.filter((t) => t.kind === 'error')).toHaveLength(1)
    expect(toastState.toasts.at(-1)).toMatchObject({ message, taskId: job.task })
    expect(leaving()).toBe(false)
  })

  it.each([['error', 'the image is not a disk', 'the image is not a disk'], ['error', undefined, 'CDI could not process the image']] as const)('fails when CDI cannot use the file (%s: %s)', async (status, said, message) => {
    const job = await ready()
    socket().receive({ done: true })
    finishTask(job.task!, status, said)
    await vi.waitFor(() => expect(job).toMatchObject({ status: 'error', error: message }))
  })

  it('fails when the file can no longer be read', async () => {
    const gone = file()
    gone.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('The file was moved or changed.', 'NotReadableError')) }) as unknown as Blob
    const job = await ready(gone)
    await vi.waitFor(() => expect(job).toMatchObject({ status: 'error', error: 'installer.iso can no longer be read: The file was moved or changed.' }))
    expect(socket().readyState).toBe(3)
  })
})

describe('cancelling', () => {
  it('stops the transfer and the task', async () => {
    const job = await ready()
    await vi.waitFor(() => expect(socket().sent).toHaveLength(1))
    cancelUpload(job)
    expect(job.status).toBe('cancelled')
    expect(socket().readyState).toBe(3)
    await vi.waitFor(() => expect(calls('tasks.stop')).toEqual([{ id: job.task }]))
    // What was still on its way changes nothing, nor does a second click.
    socket().receive({ ack: 4 })
    socket().receive({ done: true })
    cancelUpload(job)
    await new Promise((r) => setTimeout(r, 20))
    expect(job.status).toBe('cancelled')
    expect(socket().sent).toHaveLength(1)
    expect(toastState.toasts).toEqual([])
  })

  it('between two pieces sends no more', async () => {
    const slow = file()
    let read = (_: ArrayBuffer) => {}
    slow.slice = () => ({ arrayBuffer: () => new Promise((resolve) => (read = resolve)) }) as unknown as Blob
    const job = await ready(slow)
    cancelUpload(job)
    read(new ArrayBuffer(4))
    await new Promise((r) => setTimeout(r, 20))
    expect(socket().sent).toEqual([])
  })

  it('before the server has answered is not undone by the answer', async () => {
    let begin = (_: unknown) => {}
    await startApp({ gateway: { 'upload.begin': () => new Promise((resolve) => (begin = resolve)), 'tasks.stop': fail(404, 'NotFound', 'no such task') } })
    const started = startUpload(file(), target)
    cancelUpload(uploads.jobs[0])
    const before = sockets.length
    await vi.waitFor(() => expect(calls('upload.begin')).toHaveLength(1))
    const { task } = startTask('disk.upload', { kind: 'DataVolume', ...target })
    begin({ task, ticket: TICKET, path: `/ws/upload/${TICKET}` })
    expect((await started).status).toBe('cancelled')
    expect(sockets).toHaveLength(before)
    await vi.waitFor(() => expect(calls('tasks.stop')).toEqual([{ id: task }]))
  })

  it('stays cancelled when the server refuses after all', async () => {
    let refuse = (_: unknown) => {}
    await startApp({ gateway: { 'upload.begin': () => new Promise((_resolve, reject) => (refuse = reject)) } })
    const started = startUpload(file(), target)
    cancelUpload(uploads.jobs[0])
    await vi.waitFor(() => expect(calls('upload.begin')).toHaveLength(1))
    refuse({ status: 403, code: 'Forbidden', message: 'no' })
    expect((await started).status).toBe('cancelled')
  })
})
