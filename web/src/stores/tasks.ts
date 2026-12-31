import { defineStore } from 'pinia'
import { computed, reactive, ref } from 'vue'
import { gateway, type RpcError, type Subscription } from '@/api/gateway'
import type { LogLine, TaskInfo } from '@/api/types'

/** The server sends this many tasks at first: fewer means that is all there are. */
const SYNC_LIMIT = 200

/** A line can come twice: in the log that was read, and as it is written. */
function add(lines: LogLine[], line: LogLine) {
  if (!lines.some((l) => l.ts === line.ts && l.text === line.text)) lines.push(line)
}

/** The task log, live. */
export const useTasks = defineStore('tasks', () => {
  const byId = reactive(new Map<string, TaskInfo>())
  const logs = reactive(new Map<string, LogLine[]>())
  const waiters = new Map<string, Array<(task: TaskInfo) => void>>()
  /** Lines that came while a log was being read, by task. */
  const arriving = new Map<string, LogLine[]>()
  let sub: Subscription | null = null
  const connected = ref(false)
  const error = ref<RpcError | null>(null)

  function upsert(task: TaskInfo) {
    // An answer from before the end does not bring a task back to life.
    if (task.status === 'running' && (byId.get(task.id)?.status ?? 'running') !== 'running') return
    byId.set(task.id, task)
    if (task.status !== 'running') {
      for (const resolve of waiters.get(task.id) ?? []) resolve(task)
      waiters.delete(task.id)
    }
  }

  function synced(tasks: TaskInfo[]) {
    const known = new Set(tasks.map((task) => task.id))
    const before = running.value
    tasks.forEach(upsert)
    for (const task of before) {
      // Tasks live in the server's memory: one that is not there was cut off.
      if (!known.has(task.id) && tasks.length < SYNC_LIMIT) {
        upsert({ ...task, status: 'warning', endedAt: Date.now(), message: 'The server was restarted while this task ran. Check the result.' })
      } else if (logs.has(task.id)) {
        loadLog(task.id).catch(() => {
          /* the lines read so far are still right */
        })
      }
    }
  }

  function start() {
    if (sub) return
    error.value = null
    sub = gateway.subscribe('tasks', {}, (event) => {
      connected.value = true
      if (event.type === 'SYNC') synced(event.tasks)
      else if (event.type === 'UPDATE') {
        const { task, line } = event as { task: TaskInfo; line?: LogLine }
        upsert(task)
        if (!line) return
        arriving.get(task.id)?.push(line)
        const lines = logs.get(task.id)
        if (lines) add(lines, line)
      }
    }, (reason) => {
      sub = null
      connected.value = false
      error.value = reason ?? null
    })
  }

  const list = computed(() => [...byId.values()].sort((a, b) => b.startedAt - a.startedAt))
  const running = computed(() => list.value.filter((t) => t.status === 'running'))

  /** Load a task's log and keep it updated. */
  async function loadLog(id: string) {
    const later: LogLine[] = []
    arriving.set(id, later)
    try {
      const detail = await gateway.call<{ task: TaskInfo; log: LogLine[] }>('tasks.detail', { id })
      upsert(detail.task)
      later.forEach((line) => add(detail.log, line))
      logs.set(id, detail.log)
    } finally {
      if (arriving.get(id) === later) arriving.delete(id)
    }
  }

  /** Resolve when a task finishes. */
  function wait(id: string): Promise<TaskInfo> {
    const task = byId.get(id)
    if (task && task.status !== 'running') return Promise.resolve(task)
    return new Promise((resolve) => {
      const list = waiters.get(id) ?? []
      list.push(resolve)
      waiters.set(id, list)
    })
  }

  async function stopTask(id: string) {
    await gateway.call('tasks.stop', { id })
  }

  function forTarget(kind: string, namespace: string | undefined, name: string) {
    return list.value.filter((t) => t.target.kind === kind && t.target.name === name && (t.target.namespace ?? '') === (namespace ?? ''))
  }

  return { byId, logs, list, running, connected, error, start, loadLog, wait, stopTask, forTarget }
})
