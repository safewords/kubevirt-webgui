<script setup lang="ts" generic="T extends Record<string, any>">
import { computed, getCurrentInstance, onBeforeUpdate, onUpdated, ref } from 'vue'
import { faSort, faSortDown, faSortUp, faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'
import ScrollArea from './ScrollArea.vue'

export interface Column<R = any> {
  key: string
  label: string
  /** Sort / filter / default-cell value. Defaults to `row[key]`. */
  value?: (row: R) => unknown
  width?: string
  align?: 'left' | 'right' | 'center'
  sortable?: boolean
  class?: string
}

const props = withDefaults(
  defineProps<{
    columns: Column<T>[]
    rows: T[]
    rowKey: (row: T) => string
    selected?: string | null
    filterable?: boolean
    filterPlaceholder?: string
    emptyText?: string
    /** Names the table for someone who cannot see where it is. */
    label?: string
    loading?: boolean
    defaultSort?: { key: string; dir: 'asc' | 'desc' }
    /** Constrain height and scroll inside. */
    maxHeight?: string
  }>(),
  { filterable: false, emptyText: 'No items', loading: false },
)
const emit = defineEmits<{ select: [row: T]; activate: [row: T] }>()

// Rows do something only where the screen listens. The first cell is then a
// real button, so a keyboard reaches what a click on the row does.
const listeners = getCurrentInstance()!.vnode.props ?? {}
const selectable = 'onSelect' in listeners
const interactive = selectable || 'onActivate' in listeners

function press(event: MouseEvent, row: T) {
  // A selectable row is selected by the click itself, on its way up.
  if (selectable) return
  event.stopPropagation()
  if (event.detail < 2) emit('activate', row)
}

/** Two clicks on a button in the row are that button's, and the name has already opened the row. */
function onDouble(event: MouseEvent, row: T) {
  const control = (event.target as Element).closest('button, a, input, select, label')
  if (!control || (selectable && control.classList.contains('row-button'))) emit('activate', row)
}

const filter = ref('')
const sort = ref(props.defaultSort ?? null)

function cellValue(row: T, column: Column<T>): unknown {
  return column.value ? column.value(row) : row[column.key]
}

const shown = computed(() => {
  let rows = props.rows
  const q = filter.value.trim().toLowerCase()
  if (q) {
    rows = rows.filter((row) => props.columns.some((c) => String(cellValue(row, c) ?? '').toLowerCase().includes(q)))
  }
  if (sort.value) {
    const column = props.columns.find((c) => c.key === sort.value!.key)
    if (column) {
      const dir = sort.value.dir === 'asc' ? 1 : -1
      const missing = (value: unknown) => value === null || value === undefined || value === ''
      rows = [...rows].sort((a, b) => {
        const av = cellValue(a, column)
        const bv = cellValue(b, column)
        // What has no value comes last, whichever way.
        if (missing(av) || missing(bv)) return Number(missing(av)) - Number(missing(bv))
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
        return String(av).localeCompare(String(bv), undefined, { numeric: true }) * dir
      })
    }
  }
  return rows
})

// A row that goes away with the focus in it, after "Remove" say, leaves the
// focus in the table and not at the top of the page.
const table = ref<HTMLTableElement | null>(null)
let hadFocus = false
onBeforeUpdate(() => (hadFocus = table.value!.contains(document.activeElement)))
onUpdated(() => {
  if (hadFocus && document.activeElement === document.body) table.value!.parentElement!.focus({ preventScroll: true })
})

const ariaSort = (column: Column<T>) => (sort.value?.key !== column.key ? undefined : sort.value.dir === 'asc' ? 'ascending' : 'descending')

function toggleSort(column: Column<T>) {
  if (sort.value?.key !== column.key) sort.value = { key: column.key, dir: 'asc' }
  else if (sort.value.dir === 'asc') sort.value = { key: column.key, dir: 'desc' }
  else sort.value = null
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <div v-if="filterable || $slots.toolbar" class="flex flex-wrap items-center gap-2 pb-2">
      <slot name="toolbar" />
      <div v-if="filterable" class="relative ml-auto w-56 max-w-full">
        <Fa :icon="faMagnifyingGlass" class="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-xs text-fg-subtle" />
        <input v-model="filter" type="search" class="input pl-7" :placeholder="filterPlaceholder ?? 'Filter'" :aria-label="filterPlaceholder ?? 'Filter'" />
      </div>
    </div>
    <ScrollArea class="min-h-0" :label="label ?? 'Table'" :style="maxHeight ? { maxHeight } : {}">
      <table ref="table" class="table-dense">
        <thead>
          <tr>
            <th
              v-for="column in columns"
              :key="column.key"
              :style="column.width ? { width: column.width } : {}"
              :class="column.align === 'right' ? 'text-right' : column.align === 'center' ? 'text-center' : ''"
              :aria-sort="ariaSort(column)"
            >
              <span v-if="!column.label" class="sr-only">Actions</span>
              <template v-else-if="column.sortable === false">{{ column.label }}</template>
              <button v-else type="button" class="h-full cursor-pointer hover:text-fg" @click="toggleSort(column)">
                {{ column.label }}
                <Fa
                  :icon="sort?.key === column.key ? (sort.dir === 'asc' ? faSortUp : faSortDown) : faSort"
                  class="ml-1 text-[10px]"
                  :class="sort?.key === column.key ? 'text-accent' : 'opacity-30'"
                />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in shown"
            :key="rowKey(row)"
            :class="{ selected: selected === rowKey(row), 'cursor-pointer': interactive }"
            @click="emit('select', row)"
            @dblclick="onDouble($event, row)"
          >
            <td
              v-for="(column, index) in columns"
              :key="column.key"
              :class="[column.class, column.align === 'right' ? 'text-right tabular-nums' : column.align === 'center' ? 'text-center' : '']"
            >
              <component
                :is="interactive && index === 0 ? 'button' : 'span'"
                v-bind="interactive && index === 0 ? { type: 'button', 'aria-pressed': selectable ? selected === rowKey(row) : undefined, onClick: (e: MouseEvent) => press(e, row) } : {}"
                :class="interactive && index === 0 ? 'row-button' : 'contents'"
              >
                <slot :name="`cell-${column.key}`" :row="row" :value="cellValue(row, column)">{{ cellValue(row, column) ?? '—' }}</slot>
              </component>
            </td>
          </tr>
          <tr v-if="!shown.length">
            <td :colspan="columns.length" class="h-16 text-center text-fg-subtle">
              {{ loading ? 'Loading…' : filter ? 'Nothing matches the filter' : emptyText }}
            </td>
          </tr>
        </tbody>
      </table>
    </ScrollArea>
  </div>
</template>
