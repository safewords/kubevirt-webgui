/** Virtual machine screens and actions. */
import {
  faGaugeHigh, faTerminal, faFileCode, faPlay, faPowerOff, faStop, faRotateRight, faPause, faForward, faBolt,
  faDisplay, faTrash, faArrowRightArrowLeft, faScroll, faMicrochip, faCloud, faSliders, faCamera, faRoute, faClone,
  faHeadset, faTags, faNoteSticky,
} from '@fortawesome/free-solid-svg-icons'
import type { ActionDef, ObjectContext, PluginApi } from '@/plugins/registry'
import { openDialog, toast } from '@/services/dialogs'
import VmSummary from './VmSummary.vue'
import VmConsole from './VmConsole.vue'
import VmYaml from './VmYaml.vue'
import VmEvents from './VmEvents.vue'
import VmHardware from './VmHardware.vue'
import VmCloudInit from './VmCloudInit.vue'
import VmOptions from './VmOptions.vue'
import VmSnapshots from './VmSnapshots.vue'
import VmMigrations from './VmMigrations.vue'
import VmGuestAgent from './VmGuestAgent.vue'
import MigrateDialog from './MigrateDialog.vue'
import CloneDialog from './CloneDialog.vue'
import SnapshotDialog from './SnapshotDialog.vue'
import { editNotes, editTags } from './options'
import { destroy, isIn, isRunning, power, startable, stoppable } from './power'
import { hasScreen, hasSerial } from './spec'
import { held } from './update'

const subresource = (ctx: ObjectContext, resource: 'virtualmachines' | 'virtualmachineinstances', sub: string) => ({
  verb: 'update',
  group: 'subresources.kubevirt.io',
  resource,
  subresource: sub,
  namespace: ctx.namespace,
  name: ctx.name,
})

export function setupVm(api: PluginApi) {
  api.panel({ id: 'summary', kind: 'vm', title: 'Summary', icon: faGaugeHigh, order: 10, component: VmSummary })
  api.panel({ id: 'console', kind: 'vm', title: 'Console', icon: faTerminal, order: 20, component: VmConsole })
  api.panel({ id: 'hardware', kind: 'vm', title: 'Hardware', icon: faMicrochip, order: 30, component: VmHardware })
  api.panel({ id: 'cloudinit', kind: 'vm', title: 'Cloud-Init', icon: faCloud, order: 35, component: VmCloudInit, when: (ctx) => !!ctx.object })
  api.panel({ id: 'options', kind: 'vm', title: 'Options', icon: faSliders, order: 40, component: VmOptions, when: (ctx) => !!ctx.object })
  api.panel({ id: 'guest', kind: 'vm', title: 'Guest Agent', icon: faHeadset, order: 50, component: VmGuestAgent })
  api.panel({ id: 'snapshots', kind: 'vm', title: 'Snapshots', icon: faCamera, order: 60, requires: ['snapshot.kubevirt.io'], component: VmSnapshots, when: (ctx) => !!ctx.object })
  api.panel({ id: 'migrations', kind: 'vm', title: 'Migrations', icon: faRoute, order: 65, requires: ['kubevirt.io/v1/virtualmachineinstancemigrations'], component: VmMigrations })
  api.panel({ id: 'events', kind: 'vm', title: 'Events', icon: faScroll, order: 80, component: VmEvents })
  api.panel({ id: 'yaml', kind: 'vm', title: 'YAML', icon: faFileCode, order: 90, component: VmYaml })

  // An action keeps to the VM it was chosen on, wherever its dialog is answered.
  const action = (def: ActionDef) => api.action({ ...def, run: (ctx) => def.run(held(ctx)) })

  action({
    id: 'start',
    kind: 'vm',
    title: 'Start',
    icon: faPlay,
    group: 'primary',
    order: 10,
    enabled: startable,
    access: (ctx) => subresource(ctx, 'virtualmachines', 'start'),
    run: (ctx) => power(ctx, 'start'),
  })

  action({
    id: 'shutdown',
    kind: 'vm',
    group: 'power',
    order: 10,
    title: 'Shutdown',
    icon: faPowerOff,
    enabled: (ctx) => !!ctx.object && isRunning(ctx),
    access: (ctx) => subresource(ctx, 'virtualmachines', 'stop'),
    run: (ctx) => power(ctx, 'shutdown'),
  })
  action({
    id: 'stop',
    kind: 'vm',
    group: 'power',
    order: 20,
    title: 'Stop',
    icon: faStop,
    enabled: stoppable,
    access: (ctx) => subresource(ctx, 'virtualmachines', 'stop'),
    run: (ctx) => power(ctx, 'stop'),
  })
  action({
    id: 'reboot',
    kind: 'vm',
    group: 'power',
    order: 30,
    title: 'Reboot',
    icon: faRotateRight,
    enabled: (ctx) => isIn(ctx, 'running'),
    access: (ctx) => subresource(ctx, 'virtualmachineinstances', 'softreboot'),
    run: (ctx) => power(ctx, 'reboot'),
  })
  action({
    id: 'restart',
    kind: 'vm',
    group: 'power',
    order: 35,
    title: 'Restart (new instance)',
    icon: faRotateRight,
    enabled: (ctx) => !!ctx.object && isRunning(ctx),
    access: (ctx) => subresource(ctx, 'virtualmachines', 'restart'),
    run: (ctx) => power(ctx, 'restart'),
  })
  action({
    id: 'reset',
    kind: 'vm',
    group: 'power',
    order: 40,
    title: 'Reset',
    icon: faBolt,
    danger: true,
    enabled: (ctx) => isIn(ctx, 'running'),
    access: (ctx) => subresource(ctx, 'virtualmachineinstances', 'reset'),
    run: (ctx) => power(ctx, 'reset'),
  })
  action({
    id: 'pause',
    kind: 'vm',
    group: 'power',
    order: 50,
    divider: true,
    title: 'Pause',
    icon: faPause,
    enabled: (ctx) => isIn(ctx, 'running'),
    access: (ctx) => subresource(ctx, 'virtualmachineinstances', 'pause'),
    run: (ctx) => power(ctx, 'pause'),
  })
  action({
    id: 'resume',
    kind: 'vm',
    group: 'power',
    order: 60,
    title: 'Resume',
    icon: faForward,
    enabled: (ctx) => isIn(ctx, 'paused'),
    access: (ctx) => subresource(ctx, 'virtualmachineinstances', 'unpause'),
    run: (ctx) => power(ctx, 'resume'),
  })

  function popout(ctx: ObjectContext, kind: 'vnc' | 'serial') {
    const opened = window.open(`/console/${encodeURIComponent(ctx.namespace!)}/${encodeURIComponent(ctx.name)}?kind=${kind}`, `${kind}-${ctx.namespace}-${ctx.name}`, kind === 'vnc' ? 'width=1100,height=760' : 'width=980,height=640')
    if (!opened) toast('error', `Console of ${ctx.name}`, 'The browser blocked the window. Allow pop-ups for this site, or use the Console tab.')
  }

  action({
    id: 'console-vnc',
    kind: 'vm',
    group: 'console',
    order: 10,
    title: 'noVNC',
    icon: faDisplay,
    enabled: (ctx) => isRunning(ctx) && hasScreen(ctx.related.vmi ?? ctx.object),
    access: (ctx) => ({ verb: 'get', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'vnc', namespace: ctx.namespace, name: ctx.name }),
    run: (ctx) => popout(ctx, 'vnc'),
  })
  action({
    id: 'console-serial',
    kind: 'vm',
    group: 'console',
    order: 20,
    title: 'xterm.js (serial)',
    icon: faTerminal,
    enabled: (ctx) => isRunning(ctx) && hasSerial(ctx.related.vmi ?? ctx.object),
    access: (ctx) => ({ verb: 'get', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'console', namespace: ctx.namespace, name: ctx.name }),
    run: (ctx) => popout(ctx, 'serial'),
  })

  action({
    id: 'migrate',
    kind: 'vm',
    group: 'primary',
    order: 30,
    title: 'Migrate',
    icon: faArrowRightArrowLeft,
    enabled: (ctx) => isIn(ctx, 'running'),
    access: (ctx) => ({ verb: 'create', group: 'kubevirt.io', resource: 'virtualmachineinstancemigrations', namespace: ctx.namespace }),
    run: (ctx) => openDialog(MigrateDialog, { ctx }),
  })

  action({
    id: 'clone',
    kind: 'vm',
    group: 'more',
    order: 10,
    title: 'Clone',
    icon: faClone,
    requires: ['clone.kubevirt.io'],
    visible: (ctx) => !!ctx.object,
    access: (ctx) => ({ verb: 'create', group: 'clone.kubevirt.io', resource: 'virtualmachineclones', namespace: ctx.namespace }),
    run: (ctx) => openDialog(CloneDialog, { ctx }),
  })
  action({
    id: 'snapshot',
    kind: 'vm',
    group: 'more',
    order: 20,
    title: 'Take snapshot',
    icon: faCamera,
    requires: ['snapshot.kubevirt.io'],
    visible: (ctx) => !!ctx.object,
    access: (ctx) => ({ verb: 'create', group: 'snapshot.kubevirt.io', resource: 'virtualmachinesnapshots', namespace: ctx.namespace }),
    run: (ctx) => openDialog(SnapshotDialog, { ctx }),
  })
  action({
    id: 'tags',
    kind: 'vm',
    group: 'more',
    order: 30,
    divider: true,
    title: 'Edit tags',
    icon: faTags,
    visible: (ctx) => !!ctx.object,
    access: (ctx) => ({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: ctx.namespace, name: ctx.name }),
    run: editTags,
  })
  action({
    id: 'notes',
    kind: 'vm',
    group: 'more',
    order: 40,
    title: 'Edit notes',
    icon: faNoteSticky,
    visible: (ctx) => !!ctx.object,
    access: (ctx) => ({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: ctx.namespace, name: ctx.name }),
    run: editNotes,
  })

  action({
    id: 'delete',
    kind: 'vm',
    group: 'more',
    order: 90,
    divider: true,
    title: 'Remove',
    icon: faTrash,
    danger: true,
    visible: (ctx) => !!ctx.object,
    enabled: (ctx) => !ctx.object?.metadata.deletionTimestamp,
    access: (ctx) => ({ verb: 'delete', group: 'kubevirt.io', resource: 'virtualmachines', namespace: ctx.namespace, name: ctx.name }),
    run: destroy,
  })
}
