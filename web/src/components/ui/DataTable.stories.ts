import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { h, reactive } from 'vue'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { openDialog } from '@/services/dialogs'
import { realUser } from '../../../.storybook/kit/user.js'
import ConfirmDialog from './ConfirmDialog.vue'
import DataTable, { type Column } from './DataTable.vue'

interface Machine {
  name: string
  node: string | null
  memory: number
}
const machines: Machine[] = [
  { name: 'web-10', node: 'heron', memory: 4 },
  { name: 'web-2', node: 'kestrel', memory: 16 },
  { name: 'database', node: null, memory: 32 },
]
const columns: Column<Machine>[] = [
  { key: 'name', label: 'Name', width: '14rem' },
  { key: 'node', label: 'Node', align: 'center' },
  { key: 'memory', label: 'Memory (GiB)', align: 'right', value: (m) => m.memory },
]
type Args = {
  columns: Column<any>[]
  rows: Machine[]
  rowKey: (row: Machine) => string
  selected?: string | null
  filterable?: boolean
  filterPlaceholder?: string
  emptyText?: string
  label?: string
  loading?: boolean
  defaultSort?: { key: string; dir: 'asc' | 'desc' }
  maxHeight?: string
  onSelect?: (row: Machine) => void
  onActivate?: (row: Machine) => void
}
const select = fn().mockName('select')
const activate = fn().mockName('activate')
const Table = DataTable as any

const meta = {
  title: 'UI/DataTable',
  component: Table,
  args: { columns, rows: machines, rowKey: (m) => m.name, label: 'Virtual machines' },
  render: (args) => () => h('main', [h('h1', { class: 'sr-only' }, 'Virtual machines'), h(Table, args)]),
  beforeEach() {
    select.mockClear()
    activate.mockClear()
  },
} satisfies Meta<Args>
export default meta
type Story = StoryObj<Args>

/** The cells of one column, top to bottom. */
const cells = (canvasElement: HTMLElement, column = 1) => [...canvasElement.querySelectorAll(`tbody td:nth-child(${column})`)].map((td) => td.textContent!.trim())

/** Nothing happens on a click here, so nothing looks like a button. */
export const ToRead: Story = {
  async play({ canvas, canvasElement }) {
    await expect(cells(canvasElement)).toEqual(['web-10', 'web-2', 'database'])
    await expect(cells(canvasElement, 2)).toEqual(['heron', 'kestrel', '—'])
    await expect(canvas.queryByRole('button', { name: 'web-2' })).toBeNull()
    await userEvent.click(canvas.getByText('web-2'))
  },
}

/** A column whose order would say nothing has no button. */
export const NotSortable: Story = {
  args: { columns: [columns[0], { ...columns[1], sortable: false }] },
  async play({ canvas }) {
    await expect(canvas.getByRole('columnheader', { name: 'Node' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Node' })).toBeNull()
  },
}

/** Up, down, and back to the order the rows came in. Numbers inside names count as numbers. */
export const Sorted: Story = {
  async play({ canvas, canvasElement }) {
    const header = canvas.getByRole('columnheader', { name: 'Name' })
    const sort = within(header).getByRole('button')
    await userEvent.click(sort)
    await expect(cells(canvasElement)).toEqual(['database', 'web-2', 'web-10'])
    await expect(header).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.click(sort)
    await expect(cells(canvasElement)).toEqual(['web-10', 'web-2', 'database'])
    await expect(header).toHaveAttribute('aria-sort', 'descending')
    await userEvent.click(sort)
    await expect(header).not.toHaveAttribute('aria-sort')
    await userEvent.click(canvas.getByRole('button', { name: 'Memory (GiB)' }))
    await expect(cells(canvasElement, 3)).toEqual(['4', '16', '32'])
    await userEvent.click(canvas.getByRole('button', { name: 'Node' }))
    await expect(cells(canvasElement, 2)).toEqual(['heron', 'kestrel', '—'])
    await userEvent.click(canvas.getByRole('button', { name: 'Node' }))
    await expect(cells(canvasElement, 2)).toEqual(['kestrel', 'heron', '—'])
  },
}

export const SortedFromTheStart: Story = {
  args: { defaultSort: { key: 'memory', dir: 'desc' } },
  play: ({ canvasElement }) => expect(cells(canvasElement)).toEqual(['database', 'web-2', 'web-10']),
}

/** A column that was sorted by and has gone does no harm. */
export const SortedByAColumnThatIsNotThere: Story = {
  args: { defaultSort: { key: 'gone', dir: 'asc' } },
  play: ({ canvasElement }) => expect(cells(canvasElement)).toEqual(['web-10', 'web-2', 'database']),
}

export const Filtered: Story = {
  args: { filterable: true, filterPlaceholder: 'Find a machine' },
  async play({ canvas, canvasElement }) {
    const filter = canvas.getByRole('searchbox', { name: 'Find a machine' })
    await userEvent.type(filter, ' KEST')
    await expect(cells(canvasElement)).toEqual(['web-2'])
    await userEvent.type(filter, 'x')
    await expect(canvas.getByText('Nothing matches the filter')).toBeVisible()
    await userEvent.clear(filter)
    await expect(cells(canvasElement)).toHaveLength(3)
  },
}

export const Loading: Story = { args: { rows: [], loading: true, filterable: true } }
export const Empty: Story = { args: { rows: [], emptyText: 'No virtual machines yet. Create one from the header.', label: undefined } }

/** One click selects, two open. The name does the first by keyboard. */
export const Selectable: Story = {
  args: { selected: 'web-2', onSelect: select, onActivate: activate },
  async play({ canvas }) {
    const user = await realUser()
    await expect(canvas.getByRole('button', { name: 'web-2' })).toHaveAttribute('aria-pressed', 'true')
    canvas.getByRole('button', { name: 'web-10' }).focus()
    await user.keyboard('{Enter}')
    await expect(select).toHaveBeenCalledExactlyOnceWith(machines[0])
    await user.click(canvas.getByText('kestrel'))
    await expect(select).toHaveBeenLastCalledWith(machines[1])
    await expect(activate).not.toHaveBeenCalled()
    await user.dblClick(canvas.getByRole('button', { name: 'database' }))
    await expect(activate).toHaveBeenCalledExactlyOnceWith(machines[2])
  },
}

/** With nothing to select, the name opens the row, once however it is clicked. */
export const Opens: Story = {
  args: { onActivate: activate },
  async play({ canvas }) {
    const user = await realUser()
    const name = canvas.getByRole('button', { name: 'web-2' })
    await expect(name).not.toHaveAttribute('aria-pressed')
    await user.click(name)
    await expect(activate).toHaveBeenCalledExactlyOnceWith(machines[1])
    activate.mockClear()
    await user.dblClick(name)
    await expect(activate).toHaveBeenCalledOnce()
    activate.mockClear()
    await user.dblClick(canvas.getByText('heron'))
    await expect(activate).toHaveBeenCalledExactlyOnceWith(machines[0])
  },
}

const state = reactive({ rows: machines })
/** Buttons in a row are their own business, and when one takes its row away the focus stays in the table. */
export const RowActions: Story = {
  args: { onActivate: activate, columns: [...columns, { key: 'actions', label: '', sortable: false }] },
  render: (args) => () =>
    h('main', [
      h('h1', { class: 'sr-only' }, 'Virtual machines'),
      h(Table, { ...args, rows: state.rows }, {
        toolbar: () => h('button', { type: 'button', class: 'btn' }, 'Add'),
        'cell-actions': ({ row }: { row: Machine }) => h('button', { type: 'button', class: 'btn btn-sm', onClick: () => (state.rows = state.rows.filter((r) => r !== row)) }, `Remove ${row.name}`),
      }),
    ]),
  async play({ canvas, canvasElement }) {
    state.rows = machines
    await waitFor(() => expect(cells(canvasElement)).toHaveLength(3))
    await expect(canvas.getByRole('columnheader', { name: 'Actions' })).toBeVisible()
    await userEvent.dblClick(canvas.getByRole('button', { name: 'Remove web-10' }))
    await waitFor(() => expect(cells(canvasElement)).toEqual(['web-2', 'database']))
    await expect(activate).not.toHaveBeenCalled()
    await expect(canvas.getByRole('region', { name: 'Virtual machines' })).toHaveFocus()
    canvas.getByRole('button', { name: 'Add' }).focus()
    state.rows = []
    await waitFor(() => expect(canvas.getByText('No items')).toBeVisible())
    await expect(canvas.getByRole('button', { name: 'Add' })).toHaveFocus()
  },
}

/** Many rows and long names scroll inside the table, by keyboard too, with the headers in view. */
export const Long: Story = {
  args: { maxHeight: '16rem', rows: Array.from({ length: 60 }, (_, i) => ({ name: `${'a-very-long-machine-name-'.repeat(3)}${i}`, node: 'heron', memory: i })) },
  async play({ canvas }) {
    const user = await realUser()
    const region = canvas.getByRole('region', { name: 'Virtual machines' })
    region.focus()
    await user.keyboard('{End}')
    await waitFor(() => expect(region.scrollTop).toBeGreaterThan(0))
  },
}

export const Phone: Story = { args: { filterable: true, onSelect: select }, globals: { viewport: { value: 'phone320' } } }

/** Opening a dialog from a row by a double click leaves one dialog open. */
export const OpensADialog: Story = {
  render: (args) => () =>
    h('main', [h('h1', { class: 'sr-only' }, 'Virtual machines'), h(Table, { ...args, onActivate: (m: Machine) => void openDialog(ConfirmDialog, { title: m.name, message: 'Details' }) })]),
  async play({ canvas }) {
    const user = await realUser()
    await user.dblClick(canvas.getByRole('button', { name: 'web-2' }))
    await waitFor(() => expect(document.querySelectorAll('dialog')).toHaveLength(1))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'web-2' })).toHaveFocus())
  },
}
