/**
 * Uploading a file into a DataVolume, over a WebSocket.
 *
 * `upload.begin` creates the DataVolume and hands back a one-time ticket;
 * the file then goes over `/ws/upload/<ticket>` in chunks, each acknowledged
 * before the next is read, so memory stays flat for a multi-gigabyte ISO and
 * the browser never outruns the storage backend.
 *
 * Uploads live here rather than in a dialog, so closing the dialog does not
 * stop one; the Images panel lists them while they run.
 */
import { reactive } from 'vue'
import { gateway, errorMessage } from '@/api/gateway'
import { useTasks } from '@/stores/tasks'
import { toast } from '@/services/dialogs'
import type { ImageType } from './helpers'

export type UploadStatus = 'starting' | 'preparing' | 'uploading' | 'processing' | 'done' | 'error' | 'cancelled'

export interface UploadJob {
  id: number
  fileName: string
  namespace: string
  name: string
  total: number
  sent: number
  status: UploadStatus
  error?: string
  task?: string
  startedAt: number
  /** Bytes per second over the upload so far. */
  rate: number
}

export interface UploadOptions {
  namespace: string
  name: string
  imageType?: ImageType | null
  storageClass?: string | null
  /** The disk to create when the image's virtual size exceeds the file (qcow2, VMDK), e.g. `20Gi`. */
  diskSize?: string | null
}

export const uploads = reactive({ jobs: [] as UploadJob[] })

const sockets = new Map<number, WebSocket>()
let nextId = 1

/** Whether the file is still on its way, so that it can be cancelled and leaving the page would lose it. */
export function inTransit(job: UploadJob): boolean {
  return job.status === 'starting' || job.status === 'preparing' || job.status === 'uploading'
}
// The person may have cancelled during any `await`.
const isCancelled = (job: UploadJob) => job.status === 'cancelled'

window.addEventListener('beforeunload', (event) => {
  if (uploads.jobs.some(inTransit)) {
    event.preventDefault()
    event.returnValue = ''
  }
})

/** Start uploading `file`. Resolves with the job once it has started; progress is reactive. */
export async function startUpload(file: File, options: UploadOptions): Promise<UploadJob> {
  const job = reactive<UploadJob>({
    id: nextId++,
    fileName: file.name,
    namespace: options.namespace,
    name: options.name,
    total: file.size,
    sent: 0,
    status: 'starting',
    startedAt: Date.now(),
    rate: 0,
  })
  uploads.jobs.unshift(job)

  let begun: { task: string; ticket: string; path: string }
  try {
    begun = await gateway.call('upload.begin', {
      namespace: options.namespace,
      name: options.name,
      size: file.size,
      imageType: options.imageType ?? 'disk',
      storageClass: options.storageClass || undefined,
      diskSize: options.diskSize || undefined,
      fileName: file.name,
    })
  } catch (e) {
    if (isCancelled(job)) return job
    job.status = 'error'
    job.error = errorMessage(e)
    throw e
  }
  job.task = begun.task
  if (isCancelled(job)) {
    stopTask(job)
    return job
  }
  job.status = 'preparing'
  void transfer(job, file, begun.path)
  return job
}

async function transfer(job: UploadJob, file: File, path: string) {
  const socket = new WebSocket(gateway.url(path))
  socket.binaryType = 'arraybuffer'
  sockets.set(job.id, socket)

  let waitAck: ((bytes: number) => void) | null = null

  const fail = (message: string) => {
    job.status = 'error'
    job.error = message
    toast('error', `Upload of ${job.fileName} failed`, message, job.task)
  }

  socket.onmessage = async (event) => {
    let message: any
    try {
      message = JSON.parse(event.data)
    } catch {
      return
    }
    if (!inTransit(job)) return
    if (message.error) return fail(message.error)
    if (message.ack !== undefined) {
      waitAck?.(message.ack)
      return
    }
    if (message.done) {
      job.sent = job.total
      job.status = 'processing'
      const tasks = useTasks()
      const result = job.task ? await tasks.wait(job.task) : null
      if (result && result.status !== 'ok') {
        fail(result.message ?? 'CDI could not process the image')
      } else {
        job.status = 'done'
        toast('success', `Uploaded ${job.fileName}`, `${job.namespace}/${job.name} is ready`)
      }
      return
    }
    if (message.ready) {
      job.status = 'uploading'
      const chunkSize: number = message.chunkSize ?? 4 * 1024 * 1024
      const started = performance.now()
      try {
        for (let offset = 0; offset < file.size; offset += chunkSize) {
          const buffer = await file.slice(offset, Math.min(file.size, offset + chunkSize)).arrayBuffer()
          if (job.status !== 'uploading') return
          const acked = new Promise<number>((resolve) => (waitAck = resolve))
          socket.send(buffer)
          job.sent = await acked
          const seconds = (performance.now() - started) / 1000
          job.rate = seconds > 0 ? job.sent / seconds : 0
        }
      } catch (e) {
        // The file was moved, changed or on a drive that is gone.
        fail(`${job.fileName} can no longer be read: ${errorMessage(e)}`)
        socket.close()
      }
    }
  }

  socket.onclose = (event) => {
    sockets.delete(job.id)
    if (inTransit(job)) fail(event.reason || 'the upload connection closed')
  }
}

/** Stop an upload. The DataVolume is left behind for the user to remove. */
export function cancelUpload(job: UploadJob) {
  if (!inTransit(job)) return
  job.status = 'cancelled'
  sockets.get(job.id)?.close()
  if (job.task) stopTask(job)
}

function stopTask(job: UploadJob) {
  gateway.call('tasks.stop', { id: job.task }).catch(() => {})
}

export function dismissUpload(job: UploadJob) {
  const index = uploads.jobs.indexOf(job)
  if (index !== -1) uploads.jobs.splice(index, 1)
}
