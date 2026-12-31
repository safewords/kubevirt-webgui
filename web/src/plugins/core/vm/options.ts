/** The Options table: VM-wide settings, each edited in a small dialog. */
import {
  faNoteSticky, faTags, faPowerOff, faPersonWalkingArrowRight, faListOl, faHourglassHalf, faLocationDot,
  faDiagramProject, faIdCard, faGaugeSimpleHigh, faPause, faFlag, faHandHoldingHeart,
} from '@fortawesome/free-solid-svg-icons'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import type { ObjectContext } from '@/plugins/registry'
import { openDialog, toast } from '@/services/dialogs'
import { NOTES_ANNOTATION, affinityHostnames, runStrategy, tags } from '@/util/kubevirt'
import FormDialog from './FormDialog.vue'
import TagsDialog from './TagsDialog.vue'
import BootOrderDialog from './BootOrderDialog.vue'
import PlacementDialog from './PlacementDialog.vue'
import YamlDialog from './YamlDialog.vue'
import { disksOf, interfacesOf, validCpu, validName, validSize, validWhole } from './spec'
import { replacing, updateTemplate, updateVm } from './update'
import { SOFT_ANNOTATION, STRICT_ANNOTATION, isSoft, strictPlacement } from './placement'
import type { KObject } from '@/api/types'

export interface OptionRow {
  id: string
  icon: IconDefinition
  label: string
  value: string
  edit: (ctx: ObjectContext) => unknown
}

/** What a new instance of the VM is made from, as it is now. */
const specOf = (ctx: ObjectContext) => ctx.object?.spec?.template?.spec ?? {}

const saved = (what: string) => toast('success', what, 'Saved')

export async function editNotes(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Notes',
    icon: faNoteSticky,
    width: '640px',
    current: () => ({ notes: ctx.object?.metadata.annotations?.[NOTES_ANNOTATION] ?? '' }),
    fields: [{ key: 'notes', label: 'Notes', type: 'textarea', placeholder: 'What this VM is for, who owns it, how to reach it…', hint: 'Shown on the summary. Stored as an annotation on the VM.' }],
    submit: (v: Record<string, any>) => updateVm(ctx, () => ({ metadata: { annotations: { [NOTES_ANNOTATION]: v.notes.trim() ? v.notes : null } } })),
  })
  if (result) saved('Notes')
}

export async function editTags(ctx: ObjectContext) {
  const result = await openDialog(TagsDialog, { ctx })
  if (result) saved('Tags')
}

async function editRunStrategy(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Run strategy',
    icon: faPowerOff,
    current: () => {
      const strategy = runStrategy(ctx.object)
      return { strategy: strategy === '—' ? 'Halted' : strategy }
    },
    fields: [
      {
        key: 'strategy',
        label: 'Run strategy',
        type: 'select',
        options: [
          { value: 'Always', label: 'Always: keep it running (start at boot, restart on failure)' },
          { value: 'RerunOnFailure', label: 'RerunOnFailure: restart only if it fails' },
          { value: 'Once', label: 'Once: run to completion, never restart' },
          { value: 'Manual', label: 'Manual: only started and stopped by hand' },
          { value: 'Halted', label: 'Halted: keep it stopped' },
        ],
      },
    ],
    description: `Always starts ${ctx.name}, and Halted shuts it down, as soon as this is saved.`,
    submit: (v: Record<string, any>) => updateVm(ctx, () => ({ spec: { runStrategy: v.strategy, running: null } })),
  })
  if (result) saved('Run strategy')
}

async function editEviction(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Eviction strategy',
    icon: faPersonWalkingArrowRight,
    current: () => ({ strategy: specOf(ctx).evictionStrategy ?? '' }),
    fields: [
      {
        key: 'strategy',
        label: 'When its node is drained',
        type: 'select',
        options: [
          { value: '', label: 'Cluster default' },
          { value: 'LiveMigrate', label: 'LiveMigrate: move it, block the drain if it cannot' },
          { value: 'LiveMigrateIfPossible', label: 'LiveMigrateIfPossible: move it, else shut it down' },
          { value: 'External', label: 'External: let an outside controller decide' },
          { value: 'None', label: 'None: shut it down' },
        ],
      },
    ],
    submit: (v: Record<string, any>) => updateTemplate(ctx, () => ({ evictionStrategy: v.strategy || null })),
  })
  if (result) saved('Eviction strategy')
}

async function editGrace(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Shutdown timeout',
    icon: faHourglassHalf,
    current: () => ({ seconds: specOf(ctx).terminationGracePeriodSeconds ?? '' }),
    fields: [
      {
        key: 'seconds',
        label: 'Grace period',
        type: 'number',
        min: 0,
        placeholder: '180 (default)',
        hint: 'Seconds a shutdown waits for the guest before pulling the plug.',
        validate: (v: number | '') => (v === '' ? null : validWhole(v, 0)),
      },
    ],
    submit: (v: Record<string, any>) => updateTemplate(ctx, () => ({ terminationGracePeriodSeconds: v.seconds === '' ? null : Number(v.seconds) })),
  })
  if (result) saved('Shutdown timeout')
}

const hostLabel = (v: string) => (v.trim() ? validName(v.trim()) : null)

async function editHostname(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Hostname',
    icon: faIdCard,
    current: () => ({ hostname: specOf(ctx).hostname ?? '', subdomain: specOf(ctx).subdomain ?? '' }),
    fields: [
      { key: 'hostname', label: 'Hostname', type: 'text', placeholder: ctx.name, validate: hostLabel },
      { key: 'subdomain', label: 'Subdomain', type: 'text', placeholder: 'none', validate: hostLabel, hint: 'With a headless service of the same name, gives the VM <hostname>.<subdomain>.<namespace>.svc.' },
    ],
    submit: (v: Record<string, any>) => updateTemplate(ctx, () => ({ hostname: v.hostname.trim() || null, subdomain: v.subdomain.trim() || null })),
  })
  if (result) saved('Hostname')
}

async function editOvercommit(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Resource requests and limits',
    icon: faGaugeSimpleHigh,
    current: () => {
      const { requests, limits } = specOf(ctx).domain?.resources ?? {}
      return { cpuRequest: requests?.cpu ?? '', cpuLimit: limits?.cpu ?? '', memoryRequest: requests?.memory ?? '', memoryLimit: limits?.memory ?? '' }
    },
    description: 'What the scheduler reserves on the node, separately from what the guest sees. Requests below the guest size overcommit the node.',
    fields: [
      { key: 'cpuRequest', label: 'CPU request', type: 'text', placeholder: 'derived from vCPUs', validate: (v: string) => (v ? validCpu(v) : null) },
      { key: 'cpuLimit', label: 'CPU limit', type: 'text', placeholder: 'none', validate: (v: string) => (v ? validCpu(v) : null) },
      { key: 'memoryRequest', label: 'Memory request', type: 'text', placeholder: 'guest memory', validate: (v: string) => (v ? validSize(v) : null) },
      { key: 'memoryLimit', label: 'Memory limit', type: 'text', placeholder: 'none', validate: (v: string) => (v ? validSize(v) : null) },
    ],
    submit: (v: Record<string, any>) =>
      updateTemplate(ctx, () => ({
        domain: {
          resources: {
            requests: { cpu: v.cpuRequest.trim() || null, memory: v.memoryRequest.trim() || null },
            limits: { cpu: v.cpuLimit.trim() || null, memory: v.memoryLimit.trim() || null },
          },
        },
      })),
  })
  if (result) saved('Resources')
}

async function editStartStrategy(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Start paused',
    icon: faPause,
    current: () => ({ paused: specOf(ctx).startStrategy === 'Paused' }),
    fields: [{ key: 'paused', label: 'Start the VM paused', type: 'checkbox', hint: 'Handy for attaching a debugger or console before the guest runs.' }],
    submit: (v: Record<string, any>) => updateTemplate(ctx, () => ({ startStrategy: v.paused ? 'Paused' : null })),
  })
  if (result) saved('Start strategy')
}

async function editPriority(ctx: ObjectContext) {
  const result = await openDialog(FormDialog, {
    title: 'Priority class',
    icon: faFlag,
    current: () => ({ name: specOf(ctx).priorityClassName ?? '' }),
    fields: [{ key: 'name', label: 'Priority class name', type: 'text', placeholder: 'none', hint: 'Higher-priority guests can preempt lower ones when a node is full.' }],
    submit: (v: Record<string, any>) => updateTemplate(ctx, () => ({ priorityClassName: v.name.trim() || null })),
  })
  if (result) saved('Priority class')
}

function yamlEditor(field: 'affinity' | 'tolerations', title: string, description: string, check: (value: unknown) => string | null) {
  return async (ctx: ObjectContext) => {
    const result = await openDialog(YamlDialog, {
      title,
      description,
      check,
      current: () => specOf(ctx)[field],
      submit: (value: unknown) =>
        updateVm(ctx, (vm) => ({
          // Affinity written by hand is taken as the strict placement: soft
          // placement's saved copy would be stale, so it is switched off.
          metadata: field === 'affinity' && isSoft(vm) ? { annotations: { [SOFT_ANNOTATION]: null, [STRICT_ANNOTATION]: null } } : {},
          spec: { template: { spec: { [field]: replacing(vm.spec?.template?.spec?.[field], value) } } },
        })),
    })
    if (result) saved(title)
  }
}

function summarizePlacement(vm: KObject | null | undefined): string {
  const strict = strictPlacement(vm)
  const text = summarizeSelector(strict.nodeSelector ?? undefined, { affinity: { nodeAffinity: strict.nodeAffinity } })
  return isSoft(vm) ? `${text} (preferred; any allowed node when it cannot)` : text
}

function summarizeSelector(selector: Record<string, string> | undefined, spec?: any): string {
  const entries = Object.entries(selector ?? {})
  // Required node affinity restricts placement as hard as a selector does;
  // leaving it out here made a pinned VM read as "any node".
  const hosts = affinityHostnames(spec)
  const viaAffinity = hosts ? ` (affinity: only ${hosts.join(', ') || 'no node'})` : ''
  if (!entries.length) return hosts ? `only ${hosts.join(', ') || 'no node'} (set by affinity)` : 'any node'
  if (viaAffinity) return `${entries.map(([k, v]) => `${k}=${v}`).join(', ')}${viaAffinity}`
  if (entries.length === 1 && entries[0][0] === 'kubernetes.io/hostname') return `pinned to ${entries[0][1]}`
  return entries.map(([k, v]) => `${k}=${v}`).join(', ')
}

function bootOrderSummary(spec: any): string {
  const items = [
    ...disksOf(spec).filter((d) => d.bootOrder).map((d) => ({ name: d.name, order: d.bootOrder })),
    ...interfacesOf(spec).filter((i) => i.bootOrder).map((i) => ({ name: `${i.name} (network)`, order: i.bootOrder })),
  ].sort((a, b) => a.order - b.order)
  return items.length ? items.map((i) => i.name).join(', ') : 'firmware default'
}

export function optionRows(ctx: ObjectContext): OptionRow[] {
  const vm = ctx.object
  const spec = vm?.spec?.template?.spec ?? {}
  const resources = spec.domain?.resources ?? {}
  const notes = vm?.metadata.annotations?.[NOTES_ANNOTATION] ?? ''
  return [
    { id: 'name', icon: faIdCard, label: 'Name', value: `${ctx.namespace}/${ctx.name}`, edit: () => toast('info', 'Name', 'Kubernetes names cannot be changed; clone the VM to give it a new one.') },
    { id: 'notes', icon: faNoteSticky, label: 'Notes', value: notes ? notes.split('\n')[0] + (notes.includes('\n') ? ' …' : '') : 'none', edit: editNotes },
    { id: 'tags', icon: faTags, label: 'Tags', value: tags(vm).join(', ') || 'none', edit: editTags },
    { id: 'run', icon: faPowerOff, label: 'Run strategy (start at boot)', value: runStrategy(vm), edit: editRunStrategy },
    { id: 'eviction', icon: faPersonWalkingArrowRight, label: 'Eviction strategy', value: spec.evictionStrategy ?? 'cluster default', edit: editEviction },
    { id: 'boot', icon: faListOl, label: 'Boot order', value: bootOrderSummary(spec), edit: (c) => openDialog(BootOrderDialog, { ctx: c }).then((r) => r && saved('Boot order')) },
    { id: 'grace', icon: faHourglassHalf, label: 'Shutdown timeout', value: spec.terminationGracePeriodSeconds !== undefined ? `${spec.terminationGracePeriodSeconds}s` : 'default (180s)', edit: editGrace },
    { id: 'placement', icon: faLocationDot, label: 'Node placement', value: summarizePlacement(vm), edit: (c) => openDialog(PlacementDialog, { ctx: c }).then((r) => r && saved('Node placement')) },
    {
      id: 'affinity',
      icon: faDiagramProject,
      label: 'Affinity',
      // Emptied rules can leave an empty mapping behind.
      value: Object.keys(spec.affinity ?? {}).filter((k) => Object.keys(spec.affinity[k] ?? {}).length).join(', ') || 'none',
      edit: yamlEditor('affinity', 'Affinity', 'Node and pod (anti-)affinity rules, as in a pod spec. For example: keep two replicas of a service on different nodes.', (v) => (v instanceof Object && !Array.isArray(v) ? null : 'Write a mapping, such as nodeAffinity: or podAntiAffinity:')),
    },
    {
      id: 'tolerations',
      icon: faHandHoldingHeart,
      label: 'Tolerations',
      value: spec.tolerations?.length ? `${spec.tolerations.length} rule${spec.tolerations.length === 1 ? '' : 's'}` : 'none',
      edit: yamlEditor('tolerations', 'Tolerations', 'A list of tolerations, as in a pod spec, to run on tainted nodes.', (v) => (Array.isArray(v) ? null : 'Write a list: every toleration starts with a dash')),
    },
    { id: 'hostname', icon: faIdCard, label: 'Hostname', value: `${spec.hostname ?? ctx.name}${spec.subdomain ? `.${spec.subdomain}` : ''}`, edit: editHostname },
    {
      id: 'resources',
      icon: faGaugeSimpleHigh,
      label: 'Requests / limits',
      value:
        [
          resources.requests?.cpu ? `cpu request ${resources.requests.cpu}` : null,
          resources.limits?.cpu ? `cpu limit ${resources.limits.cpu}` : null,
          resources.requests?.memory ? `memory request ${resources.requests.memory}` : null,
          resources.limits?.memory ? `memory limit ${resources.limits.memory}` : null,
        ]
          .filter(Boolean)
          .join(', ') || 'derived from the guest size',
      edit: editOvercommit,
    },
    { id: 'start', icon: faPause, label: 'Start paused', value: spec.startStrategy === 'Paused' ? 'yes' : 'no', edit: editStartStrategy },
    { id: 'priority', icon: faFlag, label: 'Priority class', value: spec.priorityClassName ?? 'none', edit: editPriority },
  ]
}
