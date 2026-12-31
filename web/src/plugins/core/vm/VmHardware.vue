<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  faPlus, faPenToSquare, faTrash, faUpRightAndDownLeftFromCenter, faHardDrive, faCompactDisc, faNetworkWired,
  faShieldHalved, faDice, faDog, faRotateRight,
} from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { errorMessage, gateway, isRpcError } from '@/api/gateway'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'
import { openDialog } from '@/services/dialogs'
import { condition, liveInstance } from '@/util/kubevirt'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import DropdownMenu, { type MenuItem } from '@/components/ui/DropdownMenu.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import AddDiskDialog from './AddDiskDialog.vue'
import {
  editCpu, editDisk, editDisplay, editFirmware, editMachine, editMemory, editNic, editWatchdog, hardwareRows, hasTpm, removeDisk,
  removeListDevice, removeNic, resizeDisk, setRng, setTpm, type HardwareRow,
} from './hardware'
import { isRunning, power } from './power'
import { volumeInfo, volumesOf } from './spec'
import { held } from './update'

const props = defineProps<{ ctx: ObjectContext }>()
const inv = useInventory()
/** For what outlives this screen: a dialog, and what it saves. */
const mine = held(props.ctx)

const vm = computed(() => props.ctx.object)
const vmi = computed(() => props.ctx.related.vmi)
const usesInstancetype = computed(() => !!vm.value?.spec?.instancetype || !!vm.value?.spec?.preference)

// With an instance type or preference, the effective values only exist in the expanded spec.
const expanded = ref<any>(null)
const expandError = ref<{ message: string; status?: number } | null>(null)
/** The latest question asked. An answer to an earlier one is about an older VM. */
let asked = 0
async function expand() {
  const question = ++asked
  let answer = null
  let error = null
  if (usesInstancetype.value) {
    try {
      answer = await gateway.call('vm.expandSpec', { namespace: props.ctx.namespace, name: props.ctx.name })
    } catch (e) {
      error = { message: errorMessage(e), status: isRpcError(e) ? e.status : undefined }
    }
  }
  if (question !== asked) return
  expanded.value = answer
  expandError.value = error
}
watch(() => usesInstancetype.value && vm.value!.metadata.resourceVersion, expand, { immediate: true })

const spec = computed(() => (vm.value ? (expanded.value ?? vm.value).spec?.template?.spec : vmi.value?.spec) ?? {})
const pvcByName = computed(() => new Map(inv.pvcs.filter((p) => p.metadata.namespace === props.ctx.namespace).map((p) => [p.metadata.name, p])))
const rows = computed(() => hardwareRows(spec.value, liveInstance(vmi.value) ? vmi.value : null, { pvc: (name) => pvcByName.value.get(name) ?? null }, !!vm.value?.spec?.instancetype))

const columns: Column<HardwareRow>[] = [
  { key: 'label', label: 'Device', width: '18rem', sortable: false },
  { key: 'value', label: 'Value', sortable: false, class: 'whitespace-normal py-1 break-words min-w-64' },
]
const selectedId = ref<string | null>(null)
const selected = computed(() => rows.value.find((r) => r.id === selectedId.value) ?? null)

const restartRequired = computed(() => condition(vm.value, 'RestartRequired'))
const mayRestart = computed(() => isRunning(props.ctx) && can({ verb: 'update', group: 'subresources.kubevirt.io', resource: 'virtualmachines', subresource: 'restart', namespace: props.ctx.namespace, name: props.ctx.name }) === true)
const mayEdit = computed(() => !!vm.value && can({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: props.ctx.namespace, name: props.ctx.name }) === true)
const devices = computed(() => vm.value?.spec?.template?.spec?.domain?.devices ?? {})

const addItems = computed<MenuItem[]>(() => [
  { id: 'disk', title: 'Hard Disk', icon: faHardDrive, run: () => openDialog(AddDiskDialog, { ctx: mine }) },
  { id: 'cdrom', title: 'CD/DVD Drive', icon: faCompactDisc, run: () => openDialog(AddDiskDialog, { ctx: mine, cdrom: true }) },
  { id: 'nic', title: 'Network Device', icon: faNetworkWired, run: () => editNic(mine) },
  { id: 'tpm', title: 'TPM State', icon: faShieldHalved, divider: true, disabled: hasTpm(devices.value), run: () => setTpm(mine, true) },
  { id: 'rng', title: 'VirtIO RNG', icon: faDice, disabled: !!devices.value.rng, run: () => setRng(mine, true) },
  { id: 'watchdog', title: 'Watchdog', icon: faDog, disabled: !!devices.value.watchdog, run: () => editWatchdog(mine) },
])

function edit(row: HardwareRow) {
  if (!row.editable || !mayEdit.value) return
  switch (row.kind) {
    case 'memory':
      return editMemory(mine)
    case 'cpu':
      return editCpu(mine)
    case 'firmware':
      return editFirmware(mine)
    case 'machine':
      return editMachine(mine)
    case 'display':
      return editDisplay(mine)
    case 'disk':
      return editDisk(mine, row.name!)
    case 'nic':
      return editNic(mine, row.name)
    case 'tpm':
      return setTpm(mine, true)
    case 'watchdog':
      return editWatchdog(mine)
  }
}

function remove(row: HardwareRow) {
  switch (row.kind) {
    case 'disk':
      return removeDisk(mine, row.name!, !!row.hotplugged)
    case 'nic':
      return removeNic(mine, row.name!)
    case 'tpm':
      return setTpm(mine, false)
    case 'rng':
      return setRng(mine, false)
    case 'watchdog':
      return editWatchdog(mine, true)
    case 'gpu':
      return removeListDevice(mine, 'gpus', row.name!, 'GPU')
    case 'hostDevice':
      return removeListDevice(mine, 'hostDevices', row.name!, 'host device')
    case 'input':
      return removeListDevice(mine, 'inputs', row.name!, 'input device')
  }
}

/** The claim that a resize changes; the VM stays as it is. */
const claim = computed(() => (selected.value?.resizable ? (pvcByName.value.get(volumeInfo(volumesOf(vm.value?.spec?.template?.spec).find((v) => v.name === selected.value!.name)).claim!) ?? null) : null))
const mayResize = computed(() => !!claim.value && can({ verb: 'patch', group: '', resource: 'persistentvolumeclaims', namespace: props.ctx.namespace, name: claim.value.metadata.name }) === true)
</script>

<template>
  <div class="space-y-3 p-3">
    <Notice v-if="restartRequired?.status === 'True'" kind="warning" title="Pending changes">
      <div class="flex flex-wrap items-center gap-3">
        <span class="min-w-0 flex-1 basis-48">{{ restartRequired.message || 'The VM definition changed; restart the VM to apply it.' }}</span>
        <button type="button" class="btn btn-sm" :disabled="!mayRestart" @click="power(mine, 'restart')"><Fa :icon="faRotateRight" /> Restart now</button>
      </div>
    </Notice>
    <Notice v-if="usesInstancetype" kind="info">
      This VM takes {{ vm?.spec?.instancetype ? `its CPU and memory from instance type ${vm.spec.instancetype.name}` : '' }}{{ vm?.spec?.instancetype && vm?.spec?.preference ? ' and ' : '' }}{{ vm?.spec?.preference ? `device defaults from preference ${vm.spec.preference.name}` : '' }}. Values shown are the expanded result{{ vm?.spec?.instancetype ? '; change the instance type to resize it' : '' }}.
    </Notice>
    <LoadError v-if="expandError" what="what the instance type and preference come to" :error="expandError" @retry="expand" />
    <Notice v-if="!vm && vmi" kind="info">This is a standalone VirtualMachineInstance; its hardware cannot be changed.</Notice>

    <div class="flex flex-wrap items-center gap-1.5">
      <DropdownMenu :items="addItems" :icon="faPlus" title="Add" :disabled="!mayEdit" />
      <button type="button" class="btn" :disabled="!mayEdit || !selected?.editable" @click="edit(selected!)"><Fa :icon="faPenToSquare" /> Edit</button>
      <button type="button" class="btn" :disabled="!mayEdit || !selected?.removable" @click="remove(selected!)"><Fa :icon="faTrash" /> Remove</button>
      <button type="button" class="btn" :disabled="!mayResize" @click="resizeDisk(mine, selected!.name!, claim)"><Fa :icon="faUpRightAndDownLeftFromCenter" /> Resize disk</button>
      <span v-if="vm && !mayEdit" class="ml-2 text-xs text-fg-subtle">Read-only: you may not change this VM.</span>
    </div>

    <DataTable label="Hardware" :columns="columns" :rows="rows" :row-key="(r) => r.id" :selected="selectedId" @select="(r) => (selectedId = r.id)" @activate="edit">
      <template #cell-label="{ row }"><Fa :icon="row.icon" class="w-4 text-fg-muted" /> {{ row.label }}</template>
      <template #cell-value="{ row }">
        <span :class="row.pending ? 'text-warn' : ''">{{ row.value }}</span>
        <span v-if="row.pending" class="chip ml-2 bg-warn/15 text-warn">after restart</span>
        <span v-if="row.hotplugged" class="chip ml-2 bg-info/15 text-info">hot-plugged</span>
      </template>
    </DataTable>
    <p class="text-xs text-fg-subtle">Select a row to change it, or double-click it. Most changes apply the next time the VM starts; disks can be hot-plugged into a running VM.</p>
  </div>
</template>
