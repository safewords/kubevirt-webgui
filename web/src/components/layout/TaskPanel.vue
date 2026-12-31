<script setup lang="ts">
/** The task log and cluster log along the bottom — as in Proxmox. */
import { computed, onMounted, ref } from 'vue'
import { faChevronDown, faChevronUp, faListCheck, faScroll, faSpinner, faCircleCheck, faCircleXmark, faCircleStop, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { can } from '@/stores/access'
import { useTasks } from '@/stores/tasks'
import { useUi } from '@/stores/ui'
import { useMultiWatch } from '@/stores/watch'
import { useInventory } from '@/plugins/core/inventory'
import { openTaskLog } from '@/services/dialogs'
import { dateTime, duration } from '@/util/format'
import type { KObject } from '@/api/types'
import TaskProgress from '@/components/common/TaskProgress.vue'
import LoadError from '@/components/ui/LoadError.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import ResizeHandle from './ResizeHandle.vue'
import { useNow } from './now'
import { useTallest } from './viewport'

const tasks = useTasks()
const ui = useUi()
const inventory = useInventory()
const tab = ref<'tasks' | 'log'>('tasks')
onMounted(() => tasks.start())
const now = useNow(() => ui.taskPanelOpen && tab.value === 'tasks' && tasks.running.length > 0)

const statusIcon = {
  running: { icon: faSpinner, class: 'text-info', spin: true },
  ok: { icon: faCircleCheck, class: 'text-ok', spin: false },
  warning: { icon: faTriangleExclamation, class: 'text-warn', spin: false },
  error: { icon: faCircleXmark, class: 'text-bad', spin: false },
  stopped: { icon: faCircleStop, class: 'text-fg-subtle', spin: false },
}

// The cluster log: Kubernetes events about virtualization objects.
const everywhere = computed(() => can({ verb: 'list', resource: 'events' }))
const events = useMultiWatch(
  () => (tab.value === 'log' && ui.taskPanelOpen && everywhere.value !== undefined ? { apiVersion: 'v1', resource: 'events' } : null),
  () => (everywhere.value ? null : inventory.reachableNamespaces),
)
const VIRT_KINDS = new Set(['VirtualMachine', 'VirtualMachineInstance', 'VirtualMachineInstanceMigration', 'DataVolume', 'VirtualMachineSnapshot', 'VirtualMachineRestore', 'VirtualMachineClone', 'Node', 'PersistentVolumeClaim', 'KubeVirt', 'VirtualMachineExport', 'UsbDeviceClaim'])
const eventRows = computed(() =>
  events.items.value
    .filter((e: KObject) => VIRT_KINDS.has(e.involvedObject?.kind) || e.involvedObject?.name?.startsWith('virt-launcher-'))
    .map((e: KObject) => ({ e, ts: Date.parse(e.lastTimestamp ?? e.eventTime ?? e.metadata.creationTimestamp ?? '') || 0 }))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 300),
)
const eventsLoading = computed(() => everywhere.value === undefined || !events.synced.value)

const tallest = useTallest()

function show(which: typeof tab.value) {
  tab.value = which
  ui.taskPanelOpen = true
}
</script>

<template>
  <!-- Never more than leaves room for the page: the height was chosen in another window, maybe. -->
  <section aria-label="Tasks and cluster log" class="relative flex max-h-[70dvh] shrink-0 flex-col border-t border-line bg-surface-1" :style="ui.taskPanelOpen ? { height: `${ui.taskPanelHeight}px` } : {}">
    <ResizeHandle v-if="ui.taskPanelOpen" v-model="ui.taskPanelHeight" label="Height of the task panel" edge="top" :min="90" :max="tallest" />
    <div class="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2">
      <button type="button" class="btn btn-ghost btn-sm" :class="tab === 'tasks' ? 'bg-surface-3 text-fg' : 'text-fg-muted'" :aria-pressed="tab === 'tasks'" @click="show('tasks')">
        <Fa :icon="faListCheck" /> Tasks
        <span v-if="tasks.running.length" class="chip bg-info/20 text-info">{{ tasks.running.length }} running</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm" :class="tab === 'log' ? 'bg-surface-3 text-fg' : 'text-fg-muted'" :aria-pressed="tab === 'log'" @click="show('log')">
        <Fa :icon="faScroll" /> Cluster log
      </button>
      <button type="button" class="btn btn-ghost btn-sm ml-auto" :title="ui.taskPanelOpen ? 'Collapse' : 'Expand'" :aria-label="ui.taskPanelOpen ? 'Collapse the task panel' : 'Expand the task panel'" :aria-expanded="ui.taskPanelOpen" @click="ui.taskPanelOpen = !ui.taskPanelOpen">
        <Fa :icon="ui.taskPanelOpen ? faChevronDown : faChevronUp" />
      </button>
    </div>
    <div v-if="ui.taskPanelOpen && tab === 'tasks' && tasks.error" class="overflow-auto p-2">
      <LoadError what="the tasks" :error="tasks.error" @retry="tasks.start()" />
    </div>
    <ScrollArea v-else-if="ui.taskPanelOpen && tab === 'tasks'" label="Tasks" class="min-h-0 flex-1 rounded-none! border-0!">
      <table class="table-dense">
        <thead>
          <tr>
            <th class="w-40 max-md:hidden">Start time</th>
            <th class="w-40 max-md:hidden">End time</th>
            <th class="w-56 max-md:hidden">Target</th>
            <th class="w-48 max-md:hidden">User</th>
            <th>Description</th>
            <th class="w-80 max-md:w-auto">Status</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="task in tasks.list" :key="task.id" class="cursor-pointer" @dblclick="openTaskLog(task.id)">
            <td class="tabular-nums max-md:hidden">{{ dateTime(task.startedAt) }}</td>
            <td class="tabular-nums max-md:hidden">{{ task.endedAt ? dateTime(task.endedAt) : '' }}</td>
            <td class="truncate max-md:hidden">{{ task.target.namespace ? `${task.target.namespace}/` : '' }}{{ task.target.name }}</td>
            <td class="truncate text-fg-muted max-md:hidden">{{ task.user.replace(/^system:serviceaccount:([^:]+):(.+)$/, '$2@$1') }}</td>
            <td class="max-md:max-w-40"><button type="button" class="row-button" title="Open the log of this task" @click="openTaskLog(task.id)" @dblclick.stop><span class="truncate">{{ task.description }}</span></button></td>
            <td class="max-w-80 truncate">
              <span class="inline-flex max-w-full items-center gap-1.5" :class="statusIcon[task.status].class">
                <Fa :icon="statusIcon[task.status].icon" :spin="statusIcon[task.status].spin" />
                <TaskProgress v-if="task.status === 'running' && task.progress" :progress="task.progress" compact class="text-fg" />
                <span v-else-if="task.status === 'running'">running {{ duration(Math.max(0, now - task.startedAt)) }}</span>
                <span v-else-if="task.status === 'ok'">OK</span>
                <span v-else class="truncate" :title="task.message">{{ task.message ?? task.status }}</span>
              </span>
            </td>
          </tr>
          <tr v-if="!tasks.list.length">
            <td colspan="6" class="h-14 text-center whitespace-normal! text-fg-subtle">{{ tasks.connected ? 'No tasks yet in this session. Actions you take appear here, with their logs.' : 'Loading…' }}</td>
          </tr>
        </tbody>
      </table>
    </ScrollArea>
    <div v-else-if="ui.taskPanelOpen && events.error.value && !eventRows.length" class="overflow-auto p-2">
      <LoadError what="the cluster log" :error="events.error.value" @retry="events.retry()" />
    </div>
    <ScrollArea v-else-if="ui.taskPanelOpen" label="Cluster log" class="min-h-0 flex-1 rounded-none! border-0!">
      <table class="table-dense">
        <thead>
          <tr>
            <th class="w-40">Time</th>
            <th class="w-24">Type</th>
            <th class="w-72">Object</th>
            <th class="w-44">Reason</th>
            <th class="min-w-64">Message</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ e, ts } in eventRows" :key="e.metadata.uid">
            <td class="tabular-nums">{{ dateTime(ts) }}</td>
            <td :class="e.type === 'Warning' ? 'text-warn' : 'text-fg-muted'">{{ e.type }}</td>
            <td class="truncate">{{ e.involvedObject?.kind }} {{ e.involvedObject?.namespace ? `${e.involvedObject.namespace}/` : '' }}{{ e.involvedObject?.name }}</td>
            <td class="truncate">{{ e.reason }}</td>
            <td class="max-w-0 truncate" :title="e.message">{{ e.message }}</td>
          </tr>
          <tr v-if="!eventRows.length">
            <td colspan="5" class="h-14 text-center text-fg-subtle">{{ eventsLoading ? 'Loading…' : 'No recent events' }}</td>
          </tr>
        </tbody>
      </table>
    </ScrollArea>
  </section>
</template>
