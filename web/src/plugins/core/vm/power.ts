/** Starting, stopping and removing a VM: what is asked first, and what is sent. */
import type { ObjectContext } from '@/plugins/registry'
import { vmApi } from '@/api/k8s'
import { useInventory } from '@/plugins/core/inventory'
import { confirm, run } from '@/services/dialogs'
import { liveInstance, runStrategy, vmState } from '@/util/kubevirt'
import { volumeInfo, volumesOf } from './spec'

const state = (ctx: ObjectContext) => vmState(ctx.object, ctx.related.vmi)
export const isRunning = (ctx: ObjectContext) => ['running', 'paused', 'migrating'].includes(state(ctx))
export const isIn = (ctx: ObjectContext, ...states: string[]) => states.includes(state(ctx))

// An error state with an instance still present (ErrorUnschedulable, image
// pull failures) is a start that is stuck, not a VM that is down: KubeVirt
// refuses another start, and the way out is to stop it.
const stuckStarting = (ctx: ObjectContext) => isIn(ctx, 'error', 'unknown') && liveInstance(ctx.related.vmi)
// A stuck start whose instance never reached a node ran no guest. Start then
// discards it and tries again with the current settings (the server does it).
export const unplaced = (ctx: ObjectContext) => {
  const vmi = ctx.related.vmi
  return stuckStarting(ctx) && !vmi?.status?.nodeName && ['', 'Pending', 'Scheduling'].includes(vmi?.status?.phase ?? '')
}
/** KubeVirt starts it by itself and takes no request to; only stopping it ends that. */
const startsItself = (ctx: ObjectContext) => runStrategy(ctx.object) === 'Always'

export const startable = (ctx: ObjectContext) => !!ctx.object && (unplaced(ctx) || (isIn(ctx, 'stopped', 'error', 'unknown') && !stuckStarting(ctx) && !startsItself(ctx)))
export const stoppable = (ctx: ObjectContext) => !!ctx.object && (isRunning(ctx) || isIn(ctx, 'starting', 'stopping') || stuckStarting(ctx) || startsItself(ctx))

type Action = 'start' | 'shutdown' | 'stop' | 'reboot' | 'restart' | 'reset' | 'pause' | 'resume'

/** What each action is called, what it does to the guest, and which of them cost something. */
const ACTIONS: Record<Action, { verb: string; danger?: boolean; ask?: (ctx: ObjectContext, vm: string) => string | false }> = {
  start: {
    verb: 'Start',
    ask: (ctx, vm) =>
      unplaced(ctx) &&
      `${vm} has a start pending that never reached a node, so no guest ran. Discard it and start again with the current settings? If the cause is not fixed, the new attempt waits the same way.`,
  },
  shutdown: {
    verb: 'Shut down',
    ask: (ctx, vm) =>
      isIn(ctx, 'paused')
        ? `${vm} is paused, so its guest cannot answer: it is cut off when its grace period is over, and what it has not saved is lost. Resume it first to let it shut down.`
        : `The guest of ${vm} is asked to power off (ACPI) and given its grace period. After that it is cut off.`,
  },
  stop: { verb: 'Stop', danger: true, ask: (_ctx, vm) => `${vm} stops immediately. This is like pulling the power cable: what the guest has not saved is lost.` },
  reboot: { verb: 'Reboot', ask: (_ctx, vm) => `${vm} reboots from inside the guest. This needs the guest agent or ACPI.` },
  restart: {
    verb: 'Restart',
    ask: (_ctx, vm) => `The guest of ${vm} is shut down, and a new instance starts with the settings as they are now. It may land on another node.`,
  },
  reset: { verb: 'Reset', danger: true, ask: (_ctx, vm) => `${vm} restarts without shutting down. What the guest has not saved is lost.` },
  pause: { verb: 'Pause' },
  resume: { verb: 'Resume' },
}

/** Asked for and not answered yet: a second click asks for the same. */
const underWay = new Set<string>()

export async function power(ctx: ObjectContext, action: Action) {
  const { verb, danger, ask } = ACTIONS[action]
  const title = `${verb} ${ctx.name}`
  const message = ask?.(ctx, `${ctx.namespace}/${ctx.name}`)
  if (message && !(await confirm({ title, message, confirmText: verb, danger }))) return
  const key = `${action} ${ctx.namespace}/${ctx.name}`
  if (underWay.has(key)) return
  underWay.add(key)
  await run(title, () => vmApi.action(action, ctx.namespace!, ctx.name, { force: action === 'stop' || undefined }))
  underWay.delete(key)
}

/** The other VMs that have one of these claims: destroying it takes it from them too. */
export const alsoUsing = (ctx: ObjectContext, claims: string[]) =>
  useInventory()
    .vms.filter((vm) => vm.metadata.namespace === ctx.namespace && vm.metadata.name !== ctx.name && volumesOf(vm.spec?.template?.spec).some((v) => claims.includes(volumeInfo(v).claim!)))
    .map((vm) => vm.metadata.name)

export async function destroy(ctx: ObjectContext) {
  const claims = [...new Set(volumesOf(ctx.object?.spec?.template?.spec).map((v) => volumeInfo(v).claim).filter((c) => !!c))] as string[]
  // What the VM made, Kubernetes deletes with it.
  const made = new Set((ctx.object?.spec?.dataVolumeTemplates ?? []).map((t: any) => t.metadata?.name))
  const own = claims.filter((c) => made.has(c))
  const others = claims.filter((c) => !made.has(c))
  const users = alsoUsing(ctx, others)
  const lines = [
    `This deletes the virtual machine ${ctx.namespace}/${ctx.name}${liveInstance(ctx.related.vmi) ? ', stopping it first' : ''}.`,
    own.length ? `Its ${own.length === 1 ? 'disk' : 'disks'} ${own.join(', ')} ${own.length === 1 ? 'was' : 'were'} made with it and ${own.length === 1 ? 'goes' : 'go'} with it, data and all.` : '',
  ]
  const answer = await confirm({
    title: `Remove ${ctx.name}`,
    message: lines.filter(Boolean).join('\n'),
    confirmText: 'Remove',
    danger: true,
    typeToConfirm: ctx.name,
    options: others.length
      ? [
          {
            key: 'disks',
            label: `Also destroy ${others.join(', ')} and the data on ${others.length === 1 ? 'it' : 'them'}`,
            default: !users.length,
            hint: users.length ? `Used by ${users.join(', ')} as well, which would lose it.` : 'Otherwise kept, to be attached again.',
          },
        ]
      : [],
  })
  if (answer) await run(`Remove ${ctx.name}`, () => vmApi.delete(ctx.namespace!, ctx.name, others.length ? answer.options.disks : true, users.length > 0 && answer.options.disks), { openLog: true })
}
