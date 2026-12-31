import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gateway, type RpcError } from '@/api/gateway'
import type { LogLine, TaskInfo } from '@/api/types'
import { useTasks } from './tasks'

const task = (id: string, extra: Partial<TaskInfo> = {}): TaskInfo => ({ id, kind: 'vm.start', description: `Start lab/${id}`, target: { kind: 'VirtualMachine', namespace: 'lab', name: id }, user: 'ada', startedAt: 1000, status: 'running', ...extra })
const line = (ts: number, text: string): LogLine => ({ ts, text })

let pinia: Pinia
let emit: (event: object) => void
let end: (error?: RpcError) => void
let details: Record<string, () => unknown>
const update = (t: TaskInfo, l?: LogLine) => emit({ type: 'UPDATE', task: t, line: l })

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  vi.spyOn(gateway, 'subscribe').mockImplementation((_topic, _params, onEvent, onEnd) => ((emit = onEvent), (end = onEnd!), { id: 's1', close() {} }))
  details = {}
  vi.spyOn(gateway, 'call').mockImplementation(async (_method, params: any) => details[params.id]?.() as never)
})
afterEach(() => {
  disposePinia(pinia)
  vi.restoreAllMocks()
})

it('lists the tasks, newest first, as they change', () => {
  const t = useTasks()
  t.start()
  t.start()
  expect(gateway.subscribe).toHaveBeenCalledOnce()
  expect(t.connected).toBe(false)
  emit({ type: 'SYNC', tasks: [task('web-1'), task('web-2', { startedAt: 2000 })] })
  expect(t.connected).toBe(true)
  update(task('web-1', { status: 'ok' }), line(1, 'TASK OK'))
  emit({ type: 'something new' })
  expect(t.list.map((x) => [x.id, x.status])).toEqual([['web-2', 'running'], ['web-1', 'ok']])
  expect(t.running.map((x) => x.id)).toEqual(['web-2'])
  expect(t.forTarget('VirtualMachine', 'lab', 'web-1').map((x) => x.id)).toEqual(['web-1'])
  expect(t.forTarget('VirtualMachine', undefined, 'web-1')).toEqual([])
  update(task('drain', { target: { kind: 'Node', name: 'heron' } }))
  expect(t.forTarget('Node', undefined, 'heron')).toHaveLength(1)
})

it('says why there are none, and can try again', () => {
  const t = useTasks()
  t.start()
  end({ code: 'InternalError', status: 500, message: 'broken' })
  expect(t.error?.message).toBe('broken')
  t.start()
  expect(t.error).toBeNull()
  expect(gateway.subscribe).toHaveBeenCalledTimes(2)
  end()
  expect(t.error).toBeNull()
})

it('stops a task', async () => {
  await useTasks().stopTask('web-1')
  expect(gateway.call).toHaveBeenCalledWith('tasks.stop', { id: 'web-1' })
})

describe('waiting for a task', () => {
  it('ends when it does, or at once when it has', async () => {
    const t = useTasks()
    t.start()
    const both = Promise.all([t.wait('web-1'), t.wait('web-1')])
    update(task('web-1'))
    update(task('web-1', { status: 'error', message: 'no room' }))
    expect((await both).map((x) => x.message)).toEqual(['no room', 'no room'])
    expect((await t.wait('web-1')).status).toBe('error')
  })

  it('ends when the server has forgotten it', async () => {
    const t = useTasks()
    t.start()
    emit({ type: 'SYNC', tasks: [task('web-1'), task('web-2', { status: 'ok' })] })
    const waiting = t.wait('web-1')
    // The server was started again: its tasks were in its memory.
    emit({ type: 'SYNC', tasks: [] })
    expect(await waiting).toMatchObject({ status: 'warning', message: expect.stringContaining('restarted') })
    expect(t.running).toEqual([])
    expect(t.byId.get('web-2')?.status).toBe('ok')
  })

  it('does not take a long list for a restart', () => {
    const t = useTasks()
    t.start()
    update(task('old'))
    emit({ type: 'SYNC', tasks: Array.from({ length: 200 }, (_, i) => task(`t${i}`, { startedAt: 5000 + i })) })
    expect(t.byId.get('old')?.status).toBe('running')
  })
})

describe('a task\'s log', () => {
  it('goes on from what the server has', async () => {
    const t = useTasks()
    t.start()
    details['web-1'] = () => ({ task: task('web-1'), log: [line(1, 'Start lab/web-1')] })
    await t.loadLog('web-1')
    update(task('web-1'), line(2, 'scheduled'))
    update(task('other'), line(2, 'not asked for'))
    expect(t.logs.get('web-1')).toEqual([line(1, 'Start lab/web-1'), line(2, 'scheduled')])
    expect(t.logs.has('other')).toBe(false)
  })

  it('has every line once, whichever way it came', async () => {
    const t = useTasks()
    t.start()
    let answer!: (value: unknown) => void
    details['web-1'] = () => new Promise((resolve) => (answer = resolve))
    const loading = t.loadLog('web-1')
    // Both happened after the server had read its log, and arrive before that.
    update(task('web-1'), line(3, 'running'))
    update(task('web-1', { status: 'ok' }), line(4, 'TASK OK'))
    answer({ task: task('web-1'), log: [line(1, 'Start lab/web-1'), line(2, 'scheduled'), line(3, 'running')] })
    await loading
    // This one was in the server's log already.
    update(task('web-1', { status: 'ok' }), line(2, 'scheduled'))
    expect(t.logs.get('web-1')!.map((l) => l.text)).toEqual(['Start lab/web-1', 'scheduled', 'running', 'TASK OK'])
    expect(t.byId.get('web-1')?.status).toBe('ok')
  })

  it('has every line when two places read it at once', async () => {
    const t = useTasks()
    t.start()
    const answers: Array<(value: unknown) => void> = []
    details['web-1'] = () => new Promise((resolve) => answers.push(resolve))
    const both = [t.loadLog('web-1'), t.loadLog('web-1')]
    update(task('web-1'), line(2, 'scheduled'))
    answers[0]({ task: task('web-1'), log: [line(1, 'Start lab/web-1')] })
    await both[0]
    update(task('web-1'), line(3, 'running'))
    answers[1]({ task: task('web-1'), log: [line(1, 'Start lab/web-1')] })
    await both[1]
    expect(t.logs.get('web-1')!.map((l) => l.text)).toEqual(['Start lab/web-1', 'scheduled', 'running'])
  })

  it('fills in what was written while the connection was lost', async () => {
    const t = useTasks()
    t.start()
    details['web-1'] = () => ({ task: task('web-1'), log: [line(1, 'Start lab/web-1')] })
    await t.loadLog('web-1')
    details['web-1'] = () => ({ task: task('web-1', { status: 'ok' }), log: [line(1, 'Start lab/web-1'), line(2, 'TASK OK')] })
    emit({ type: 'SYNC', tasks: [task('web-1', { status: 'ok' })] })
    await vi.waitFor(() => expect(t.logs.get('web-1')).toHaveLength(2))
    // One that has ended has nothing to fill in.
    vi.mocked(gateway.call).mockClear()
    emit({ type: 'SYNC', tasks: [task('web-1', { status: 'ok' })] })
    expect(gateway.call).not.toHaveBeenCalled()
  })

  it('keeps the lines it has when they cannot be read again', async () => {
    const t = useTasks()
    t.start()
    details['web-1'] = () => ({ task: task('web-1'), log: [line(1, 'Start lab/web-1')] })
    await t.loadLog('web-1')
    details['web-1'] = () => {
      throw new Error('lost')
    }
    emit({ type: 'SYNC', tasks: [task('web-1')] })
    await Promise.resolve()
    expect(t.logs.get('web-1')).toHaveLength(1)
    await expect(t.loadLog('web-1')).rejects.toThrow('lost')
  })
})
