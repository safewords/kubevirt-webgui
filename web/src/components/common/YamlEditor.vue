<script setup lang="ts">
/** A CodeMirror YAML editor that follows the app theme. */
import { onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { EditorView, basicSetup } from 'codemirror'
import { EditorState, Compartment, Transaction } from '@codemirror/state'
import { yaml } from '@codemirror/lang-yaml'
import { oneDark } from '@codemirror/theme-one-dark'

const props = withDefaults(
  defineProps<{
    modelValue: string
    /** Names the document for someone who cannot see where it is: "VirtualMachine web-1 as YAML". */
    label: string
    readonly?: boolean
  }>(),
  { readonly: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const hintId = useId()
const host = ref<HTMLElement | null>(null)
let view: EditorView
const theme = new Compartment()
const editable = new Compartment()

function isDark() {
  return document.documentElement.classList.contains('dark')
}

const baseTheme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--surface-0)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)' },
  '.cm-gutters': { backgroundColor: 'var(--surface-1)', borderRight: '1px solid var(--line)', color: 'var(--fg-subtle)' },
  '.cm-activeLineGutter': { color: 'var(--fg)' },
})

const mode = () => [
  EditorState.readOnly.of(props.readonly),
  EditorView.contentAttributes.of({ 'aria-label': props.label, tabindex: '0', ...(props.readonly ? {} : { 'aria-describedby': hintId }) }),
]

const INDENT = '  '
/** Two spaces at the cursor, or at the start of every selected line; `out` takes them away. */
function indent({ state, dispatch }: EditorView, out: boolean) {
  const { from, to, empty } = state.selection.main
  if (empty && !out) return dispatch(state.replaceSelection(INDENT))
  const changes = []
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
    const line = state.doc.line(n)
    changes.push(out ? { from: line.from, to: line.from + /^ {0,2}/.exec(line.text)![0].length } : { from: line.from, insert: INDENT })
  }
  dispatch({ changes })
}

/** Escape was pressed: the next Tab leaves the editor. */
let leaving = false
function setLeaving(value: boolean) {
  leaving = value
  view.setTabFocusMode(value)
}
let firstEscape = false
/** Sees every key, also one that closes a list of suggestions or drops a selection. */
function watchKey({ key }: KeyboardEvent) {
  if (key === 'Shift' || key === 'Tab') return
  firstEscape = key === 'Escape' && !leaving
  setLeaving(key === 'Escape')
}
function onKey(event: KeyboardEvent) {
  if (props.readonly) return false
  if (event.key === 'Tab') {
    indent(view, event.shiftKey)
    return true
  }
  // The first Escape is the editor's own. A second one closes the dialog it is in.
  return event.key === 'Escape' && firstEscape
}

let observer: MutationObserver
onMounted(() => {
  view = new EditorView({
    parent: host.value!,
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        basicSetup,
        yaml(),
        baseTheme,
        theme.of(isDark() ? oneDark : []),
        editable.of(mode()),
        EditorView.domEventObservers({ keydown: watchKey, blur: () => setLeaving(false) }),
        EditorView.domEventHandlers({ keydown: onKey }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) emit('update:modelValue', update.state.doc.toString())
        }),
      ],
    }),
  })
  observer = new MutationObserver(() => view.dispatch({ effects: theme.reconfigure(isDark() ? oneDark : []) }))
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
})

/** Only what differs is replaced, so the cursor and the scroll position stay, and undo does not bring back an older version. */
watch(
  () => props.modelValue,
  (value) => {
    const old = view.state.doc.toString()
    const next = value.replace(/\r\n?/g, '\n')
    if (next === old) return
    let from = 0
    while (from < old.length && old[from] === next[from]) from++
    let to = old.length
    let end = next.length
    while (to > from && end > from && old[to - 1] === next[end - 1]) {
      to--
      end--
    }
    view.dispatch({ changes: { from, to, insert: next.slice(from, end) }, annotations: Transaction.addToHistory.of(false) })
  },
)
watch(
  () => [props.readonly, props.label],
  () => view.dispatch({ effects: editable.reconfigure(mode()) }),
)

onBeforeUnmount(() => {
  observer.disconnect()
  view.destroy()
})

defineExpose({ focus: () => view.focus() })
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-1">
    <div ref="host" class="min-h-0 flex-1 overflow-hidden rounded-md border border-line focus-within:border-accent" />
    <p v-if="!readonly" :id="hintId" class="shrink-0 text-xs text-fg-subtle">Tab indents. To leave the editor by keyboard, press Escape, then Tab.</p>
  </div>
</template>
