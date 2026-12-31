/**
 * The server's end of `/ws`, for stories and unit tests.
 *
 * It speaks the protocol of docs/extending/gateway-protocol.md over the kit's
 * mock sockets, and answers the generic methods from a `Cluster`. A story
 * changes one answer by name; anything it does not know fails the story:
 *
 *     parameters: {
 *       gateway: {
 *         'vm.migrate': fail(403, 'Forbidden', 'migrations are not allowed here'),
 *         'vm.guest': never,                       // the loading state
 *         'metrics.vmi': ({ emit }) => emit({ type: 'idle' }),
 *         'watch nodes': ({ end }) => end({ … }),  // one resource's watch
 *       },
 *     }
 */
import { sockets, type MockSocket } from '../../.storybook/kit/mockSocket.js'
import type { RpcError } from '@/api/gateway'
import type { LogLine, TaskInfo } from '@/api/types'
import { Cluster, type Selection } from './cluster'
import { discovery } from './fixtures/discovery'
import { hello, user } from './fixtures/session'

export interface Asked {
  params: any
  cluster: Cluster
  /** For a topic: send one event. */
  emit: (data: unknown) => void
  /** For a topic: the subscription is over. */
  end: (error?: RpcError) => void
}
export type Answer = (asked: Asked) => unknown

/** The call is refused. */
export const fail = (status: number, code: string, message: string): Answer => () => {
  throw { status, code, message }
}
/** The call is never answered: the loading state. */
export const never: Answer = () => new Promise(() => {})

/** `verb resource`, or `verb resource/subresource`; `*` stands for any. */
export type Denied = string[]

let cluster = new Cluster([])
let answers: Record<string, Answer> = {}
let denied: Denied = []
let unknown: string[] = []
let tasks: Array<{ task: TaskInfo; log: LogLine[] }> = []
let inFlight = 0
let taskListeners = new Set<(event: object) => void>()

/** Every call and subscription the app made, in order. */
export const asked: Array<{ name: string; params: any }> = []
/** The parameters of each call to one method. */
export const calls = (name: string) => asked.filter((a) => a.name === name).map((a) => a.params)
export const unansweredCalls = () => [...new Set(unknown)]
export const theCluster = () => cluster

export interface Scenario {
  objects?: ConstructorParameters<typeof Cluster>[0]
  gateway?: Record<string, Answer>
  denied?: Denied
  tasks?: Array<{ task: TaskInfo; log: LogLine[] }>
}

export function setScenario(scenario: Scenario = {}) {
  cluster = new Cluster(scenario.objects ?? [])
  answers = { ...defaults, ...scenario.gateway }
  denied = scenario.denied ?? []
  tasks = structuredClone(scenario.tasks ?? [])
  taskListeners = new Set()
  unknown = []
  asked.length = 0
  inFlight = 0
}

/** Resolves once every call has been answered. */
export async function gatewaySettled(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (let quiet = 0; quiet < 3 && Date.now() < deadline; quiet = inFlight ? 0 : quiet + 1) await new Promise((r) => setTimeout(r, 15))
}

export function isAllowed({ verb, resource, subresource }: { verb: string; resource: string; subresource?: string }) {
  const wanted = subresource ? `${resource}/${subresource}` : resource
  return !denied.some((rule) => {
    const [v, r] = rule.split(' ')
    return (v === '*' || v === verb) && (r === '*' || r === wanted)
  })
}

function demand(verb: string, params: Selection) {
  if (isAllowed({ verb, resource: params.resource })) return
  const group = params.apiVersion.includes('/') ? params.apiVersion.split('/')[0] : ''
  const where = params.namespace ? `in the namespace "${params.namespace}"` : 'at the cluster scope'
  throw {
    code: 'Forbidden',
    status: 403,
    message: `${params.resource}${group ? `.${group}` : ''} is forbidden: User "${user.username}" cannot ${verb} resource "${params.resource}" in API group "${group}" ${where}`,
  }
}

// --- tasks ---------------------------------------------------------------------

let taskSeq = 0

/** A task began, moved or ended, with an optional log line. */
export function announceTask(task: TaskInfo, line?: LogLine) {
  const known = tasks.find((t) => t.task.id === task.id)
  if (known) known.task = task
  else tasks.push({ task, log: [] })
  if (line) tasks.find((t) => t.task.id === task.id)!.log.push(line)
  for (const listener of taskListeners) listener({ type: 'UPDATE', task, line: line ?? null })
}

/** What every long operation answers: a task, running until `finishTask`. */
export function startTask(kind: string, target: TaskInfo['target'], description = `${kind} ${target.name}`): { task: string } {
  const startedAt = Date.now()
  const id = `UPID:${user.username}:${startedAt.toString(16)}:${++taskSeq}:${kind}:${target.namespace ? `${target.namespace}/` : ''}${target.name}`
  announceTask({ id, kind, description, target, user: user.username, startedAt, status: 'running' }, { ts: startedAt, text: description })
  return { task: id }
}

export function finishTask(id: string, status: TaskInfo['status'] = 'ok', message?: string) {
  const { task } = tasks.find((t) => t.task.id === id)!
  announceTask({ ...task, status, message, endedAt: Date.now() }, { ts: Date.now(), text: status === 'ok' ? 'TASK OK' : `TASK ERROR: ${message}` })
}

const asTask = (kind: string): Answer => ({ params }) => startTask(kind, { kind: kind.startsWith('node.') ? 'Node' : kind.startsWith('datavolume.') ? 'DataVolume' : 'VirtualMachine', namespace: params.namespace, name: params.name ?? params.vm?.metadata?.name })

// --- what the server knows by itself ---------------------------------------------

const defaults: Record<string, Answer> = {
  'auth.login': () => ({ ticket: 'ticket-for-stories', user, expires: Math.floor(Date.now() / 1000) + 8 * 3600 }),
  'auth.resume': () => ({ user, expires: Math.floor(Date.now() / 1000) + 8 * 3600 }),
  'auth.renew': () => ({ ticket: 'renewed-ticket', user, expires: Math.floor(Date.now() / 1000) + 8 * 3600 }),
  'auth.logout': () => ({ ok: true }),
  'cluster.discovery': () => discovery,
  'cluster.namespaces': () => {
    if (!isAllowed({ verb: 'list', resource: 'namespaces' })) return { canList: false, namespaces: [{ name: user.homeNamespace, phase: 'Active' }] }
    return {
      canList: true,
      namespaces: cluster.list({ apiVersion: 'v1', resource: 'namespaces' }).map(({ metadata, status }) => ({
        name: metadata.name,
        phase: status?.phase,
        labels: metadata.labels,
        annotations: metadata.annotations,
        created: metadata.creationTimestamp,
      })),
    }
  },
  'access.review': ({ params }) => params.checks.map((check: any) => ({ allowed: isAllowed(check), reason: null })),
  'resource.list': ({ params }) => (demand('list', params), { items: cluster.list(params), metadata: { resourceVersion: '5000' } }),
  'resource.get': ({ params }) => (demand('get', params), cluster.get(params)),
  'resource.create': ({ params }) => (demand('create', params), cluster.create(params, params.body, params.dryRun)),
  'resource.replace': ({ params }) => (demand('update', params), cluster.replace(params, params.body, params.dryRun)),
  'resource.patch': ({ params }) => (demand('patch', params), cluster.patch(params, params.patch, params.patchType, params.dryRun)),
  'resource.delete': ({ params }) => (demand('delete', params), cluster.delete(params)),
  'tasks.detail': ({ params }) => {
    const found = tasks.find((t) => t.task.id === params.id)
    if (!found) throw { code: 'NotFound', status: 404, message: 'no such task' }
    return { task: found.task, log: [...found.log] }
  },
  'tasks.stop': ({ params }) => (finishTask(params.id, 'stopped', 'stopped by the user'), { stopped: true }),
  ...Object.fromEntries(
    [
      'vm.start', 'vm.stop', 'vm.shutdown', 'vm.restart', 'vm.reboot', 'vm.reset', 'vm.pause', 'vm.resume', 'vm.freeze', 'vm.unfreeze',
      'vm.migrate', 'vm.create', 'vm.delete', 'vm.clone', 'vm.snapshot', 'vm.restore', 'datavolume.create', 'node.drain',
    ].map((kind) => [kind, asTask(kind)]),
  ),
  // Topics.
  tasks: ({ emit }) => {
    emit({ type: 'SYNC', tasks: tasks.map((t) => t.task) })
    taskListeners.add(emit)
  },
  watch: ({ params, emit, end }) => {
    try {
      demand('list', params)
    } catch (error) {
      return end(error as RpcError)
    }
    emit({ type: 'SYNC', items: cluster.list(params), resourceVersion: '5000' })
    return cluster.watch(params, emit)
  },
  'metrics.vmi': ({ emit }) => emit({ type: 'idle' }),
  'metrics.node': ({ emit }) => emit({ type: 'idle' }),
  'metrics.nodes': ({ emit }) => emit({ type: 'nodes', nodes: {} }),
  'migration.progress': ({ emit }) => emit({ migrating: false }),
}

// --- the socket ------------------------------------------------------------------

function answerFor(name: string, params: any): Answer {
  const found = (name === 'watch' && answers[`watch ${params.resource}`]) || answers[name]
  if (found) return found
  unknown.push(`gateway method ${name}`)
  return fail(404, 'NotFound', `no method ${name}`)
}

/** Make a mock socket the gateway. `silent` never says hello. */
export function serve(socket: MockSocket, { silent = false, greeting = hello }: { silent?: boolean; greeting?: object } = {}) {
  const stops = new Map<string, unknown>()
  const say = (frame: object) => socket.readyState === 1 && socket.receive(frame)

  socket.addEventListener('open', () => {
    if (!silent) say({ op: 'hello', ...greeting })
  })
  socket.send = async (data: unknown) => {
    socket.sent.push(data)
    const frame = JSON.parse(String(data))
    if (frame.op === 'ping') return say({ id: frame.id, op: 'pong', ts: Date.now() })
    if (frame.op === 'unsubscribe') {
      const stop = stops.get(frame.id)
      if (typeof stop === 'function') stop()
      stops.delete(frame.id)
      return say({ id: frame.id, op: 'end' })
    }
    const topic = frame.op === 'subscribe'
    const name = topic ? frame.topic : frame.method
    asked.push({ name, params: frame.params })
    const run = answerFor(name, frame.params)
    const context: Asked = {
      params: frame.params,
      cluster,
      emit: (event) => say({ id: frame.id, op: 'event', data: JSON.parse(JSON.stringify(event)) }),
      end: (error) => say({ id: frame.id, op: 'end', ...(error ? { error } : {}) }),
    }
    // An answer never arrives before the browser has finished asking.
    await null
    if (topic) {
      stops.set(frame.id, run(context))
      return
    }
    const counts = run !== never
    if (counts) inFlight++
    try {
      say({ id: frame.id, op: 'result', result: JSON.parse(JSON.stringify((await run(context)) ?? null)) })
    } catch (error) {
      say({ id: frame.id, op: 'error', error })
    } finally {
      if (counts) inFlight--
    }
  }
}

const Mock = globalThis.WebSocket
let options: Parameters<typeof serve>[1] = {}
/** How the server greets the next connections. */
export const greetWith = (next: Parameters<typeof serve>[1]) => (options = next)

// The gateway's own socket is answered here; consoles and uploads stay plain
// mock sockets, for the story to speak into: `sockets.at(-1)`.
globalThis.WebSocket = new Proxy(Mock, {
  construct(target, args: [string, string?]) {
    const socket = new target(...args)
    if (new URL(args[0], location.href).pathname === '/ws' && sockets.includes(socket as never)) serve(socket as never, options)
    return socket
  },
})
