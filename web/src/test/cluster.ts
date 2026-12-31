/**
 * A Kubernetes API small enough to read: the objects a story or a test put in
 * it, selected, patched and watched the way the real one does it.
 */
import type { KObject } from '@/api/types'
import { RESOURCES } from './fixtures/discovery'

export interface Selection {
  apiVersion: string
  resource: string
  namespace?: string
  name?: string
  labelSelector?: string
  fieldSelector?: string
}

export type ClusterEvent = { type: 'ADDED' | 'MODIFIED' | 'DELETED'; object: KObject }

const at = (object: any, path: string) => path.split('.').reduce((value, key) => value?.[key], object)
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/** `a=b`, `a!=b`, `a` and `a in (b,c)`, joined by commas. */
function matches(selector: string | undefined, read: (key: string) => unknown): boolean {
  return (selector?.match(/[^,(]+(\([^)]*\))?/g) ?? []).every((term) => {
    const among = /^\s*(\S+)\s+in\s+\(([^)]*)\)/.exec(term)
    if (among) return among[2].split(',').map((v) => v.trim()).includes(String(read(among[1])))
    const [key, value] = term.split(/!?==?/).map((part) => part.trim())
    if (value === undefined) return read(key) !== undefined
    return (String(read(key) ?? '') === value) !== term.includes('!=')
  })
}

/** RFC 7386. */
function mergePatch(target: any, patch: any): any {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const out = target && typeof target === 'object' && !Array.isArray(target) ? { ...target } : {}
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key]
    else out[key] = mergePatch(out[key], value)
  }
  return out
}

/** RFC 6902, the operations this app sends. */
function jsonPatch(target: any, operations: Array<{ op: string; path: string; value?: unknown }>): any {
  for (const { op, path, value } of operations) {
    const keys = path.split('/').slice(1).map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'))
    const last = keys.pop()!
    const parent = keys.reduce((node, key) => node?.[key], target)
    if (parent === undefined || (op !== 'add' && !(last in parent))) throw { code: 'Invalid', status: 422, message: `the server rejected our request: ${op} ${path} names nothing` }
    if (op === 'test') {
      if (JSON.stringify(parent[last]) !== JSON.stringify(value)) throw { code: 'Invalid', status: 422, message: `the server rejected our request: testing ${path} failed` }
    } else if (Array.isArray(parent)) {
      if (op === 'add') parent.splice(last === '-' ? parent.length : Number(last), 0, value)
      else if (op === 'remove') parent.splice(Number(last), 1)
      else parent[Number(last)] = value
    } else if (op === 'remove') delete parent[last]
    else parent[last] = value
  }
  return target
}

export class Cluster {
  private version = 5000
  private listeners = new Set<(event: ClusterEvent) => void>()

  constructor(public objects: KObject[]) {}

  /** What the server knows an object's collection as. */
  private in(object: KObject, { apiVersion, resource }: Selection) {
    return object.apiVersion === apiVersion && RESOURCES[apiVersion]?.some((r) => r.name === resource && r.kind === object.kind)
  }

  list(selection: Selection): KObject[] {
    return this.objects.filter(
      (o) =>
        this.in(o, selection) &&
        (!selection.namespace || o.metadata.namespace === selection.namespace) &&
        (!selection.name || o.metadata.name === selection.name) &&
        matches(selection.labelSelector, (key) => o.metadata.labels?.[key]) &&
        matches(selection.fieldSelector, (key) => at(o, key)),
    )
  }

  get(selection: Selection): KObject {
    const found = this.list(selection)[0]
    if (!found) {
      const group = selection.apiVersion.includes('/') ? `.${selection.apiVersion.split('/')[0]}` : ''
      throw { code: 'NotFound', status: 404, message: `${selection.resource}${group} "${selection.name}" not found` }
    }
    return found
  }

  watch(selection: Selection, emit: (event: ClusterEvent) => void): () => void {
    const listener = (event: ClusterEvent) => {
      if (new Cluster([event.object]).list(selection).length) emit(event)
    }
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private announce(type: ClusterEvent['type'], object: KObject) {
    object.metadata.resourceVersion = String(++this.version)
    for (const listener of [...this.listeners]) listener({ type, object: copy(object) })
    return copy(object)
  }

  create(selection: Selection, body: KObject, dryRun = false): KObject {
    const kind = RESOURCES[selection.apiVersion]?.find((r) => r.name === selection.resource)?.kind
    const object = copy({ apiVersion: selection.apiVersion, kind, ...body }) as KObject
    object.metadata.name ??= `${object.metadata.generateName}x7k2p`
    if (selection.namespace) object.metadata.namespace = selection.namespace
    if (this.list({ ...selection, name: object.metadata.name }).length) {
      throw { code: 'AlreadyExists', status: 409, message: `${selection.resource} "${object.metadata.name}" already exists` }
    }
    if (dryRun) return object
    object.metadata.uid = `uid-new-${this.version}`
    object.metadata.creationTimestamp = new Date().toISOString()
    this.objects.push(object)
    return this.announce('ADDED', object)
  }

  replace(selection: Selection, body: KObject, dryRun = false): KObject {
    return this.save(selection, copy(body), dryRun)
  }

  patch(selection: Selection, patch: unknown, type = 'merge', dryRun = false): KObject {
    const existing = copy(this.get(selection))
    return this.save(selection, type === 'json' ? jsonPatch(existing, patch as never) : mergePatch(existing, patch), dryRun)
  }

  /** Refused when it was made from an older version than the one there is. */
  private save(selection: Selection, next: KObject, dryRun: boolean): KObject {
    const existing = this.get(selection)
    if (next.metadata.resourceVersion && next.metadata.resourceVersion !== existing.metadata.resourceVersion) {
      throw { code: 'Conflict', status: 409, message: `Operation cannot be fulfilled on ${selection.resource} "${selection.name}": the object has been modified; please apply your changes to the latest version and try again` }
    }
    return dryRun ? next : this.put(existing, next)
  }

  private put(existing: KObject, next: KObject): KObject {
    this.objects[this.objects.indexOf(existing)] = next
    return this.announce('MODIFIED', next)
  }

  /** Change an object from outside the app: what `kubectl` or a controller did. */
  change(selection: Selection, patch: object): KObject {
    return this.patch(selection, patch)
  }

  add(object: KObject) {
    this.objects.push(object)
    this.announce('ADDED', object)
  }

  delete(selection: Selection): object {
    const existing = this.get(selection)
    this.objects.splice(this.objects.indexOf(existing), 1)
    this.announce('DELETED', existing)
    return { kind: 'Status', apiVersion: 'v1', status: 'Success' }
  }
}
