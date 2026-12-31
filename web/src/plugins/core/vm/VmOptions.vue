<script setup lang="ts">
import { computed, ref } from 'vue'
import { faPenToSquare } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { can } from '@/stores/access'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import Notice from '@/components/ui/Notice.vue'
import { optionRows, type OptionRow } from './options'
import { held } from './update'

const props = defineProps<{ ctx: ObjectContext }>()
/** For what outlives this screen: a dialog, and what it saves. */
const mine = held(props.ctx)

const rows = computed(() => (props.ctx.object ? optionRows(props.ctx) : []))
const columns: Column<OptionRow>[] = [
  { key: 'label', label: 'Option', width: '18rem', sortable: false },
  { key: 'value', label: 'Value', sortable: false, class: 'whitespace-normal py-1 break-words min-w-64' },
]
const selectedId = ref<string | null>(null)
const selected = computed(() => rows.value.find((r) => r.id === selectedId.value) ?? null)
const mayEdit = computed(() => can({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: props.ctx.namespace, name: props.ctx.name }) === true)

function edit(row: OptionRow) {
  if (mayEdit.value) row.edit(mine)
}
</script>

<template>
  <div class="space-y-3 p-3">
    <Notice v-if="!ctx.object" kind="info">Options belong to a VirtualMachine; a standalone instance has none.</Notice>
    <template v-else>
      <div class="flex flex-wrap items-center gap-1.5">
        <button type="button" class="btn" :disabled="!mayEdit || !selected" @click="edit(selected!)"><Fa :icon="faPenToSquare" /> Edit</button>
        <span v-if="!mayEdit" class="ml-2 text-xs text-fg-subtle">Read-only: you may not change this VM.</span>
      </div>
      <DataTable label="Options" :columns="columns" :rows="rows" :row-key="(r) => r.id" :selected="selectedId" @select="(r) => (selectedId = r.id)" @activate="edit">
        <template #cell-label="{ row }"><Fa :icon="row.icon" class="w-4 text-fg-muted" /> {{ row.label }}</template>
      </DataTable>
      <p class="text-xs text-fg-subtle">Select a row to change it, or double-click it. Scheduling changes apply the next time the VM starts.</p>
    </template>
  </div>
</template>
