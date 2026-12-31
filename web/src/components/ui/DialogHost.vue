<script setup lang="ts">
import { ref } from 'vue'
import { closeDialog, dialogState, dismissToast, holdToast, openTaskLog, toastState, topModal } from '@/services/dialogs'
import { faCircleCheck, faCircleExclamation, faCircleInfo, faTriangleExclamation, faXmark, faListCheck } from '@fortawesome/free-solid-svg-icons'

const icons = { success: faCircleCheck, error: faCircleExclamation, info: faCircleInfo, warning: faTriangleExclamation }
/** The icon and its colour, for someone who sees neither. */
const words = { success: 'Done', error: 'Failed', info: 'Note', warning: 'Warning' }
const colors = { success: 'text-ok', error: 'text-bad', info: 'text-info', warning: 'text-warn' }

const region = ref<HTMLElement | null>(null)
/** What had the focus before it came here: it gets it back when the toast goes. */
let before: HTMLElement | null = null
const holds = new Map<number, Set<'pointer' | 'focus'>>()

/** A toast stays until both the pointer and the focus have left it. */
function hold(id: number, by: 'pointer' | 'focus', held: boolean) {
  const reasons = holds.get(id) ?? new Set()
  holds.set(id, reasons)
  if (held) reasons.add(by)
  else if (reasons.delete(by) && !reasons.size) holds.delete(id)
  holdToast(id, reasons.size > 0)
}
function onFocusIn(id: number, event: FocusEvent) {
  hold(id, 'focus', true)
  const from = event.relatedTarget as HTMLElement | null
  if (!region.value!.contains(from)) before = from
}
function leave(id: number, taskId?: string) {
  before?.focus()
  holds.delete(id)
  dismissToast(id)
  if (taskId) openTaskLog(taskId)
}
</script>

<template>
  <component
    :is="dialog.component"
    v-for="dialog in dialogState.stack"
    :key="dialog.id"
    v-bind="dialog.props"
    @close="(result: unknown) => closeDialog(dialog.id, result)"
  />
  <!-- Inside the open dialog when there is one: everything outside it is inert. -->
  <Teleport :to="topModal ?? 'body'" :disabled="!topModal">
    <div ref="region" class="pointer-events-none fixed right-4 bottom-4 left-4 z-[60] flex flex-col gap-2 sm:left-auto sm:w-[360px]" role="status">
      <TransitionGroup name="toast">
        <div
          v-for="t in toastState.toasts"
          :key="t.id"
          class="card pointer-events-auto flex items-start gap-2.5 p-3 shadow-xl shadow-black/30"
          @mouseenter="hold(t.id, 'pointer', true)"
          @mouseleave="hold(t.id, 'pointer', false)"
          @focusin="onFocusIn(t.id, $event)"
          @focusout="hold(t.id, 'focus', false)"
        >
          <Fa :icon="icons[t.kind]" :class="colors[t.kind]" class="mt-0.5" />
          <div class="min-w-0 flex-1">
            <div class="font-semibold break-words"><span class="sr-only">{{ words[t.kind] }}: </span>{{ t.title }}</div>
            <div v-if="t.message" class="break-words text-fg-muted">{{ t.message }}</div>
            <button v-if="t.taskId" type="button" class="mt-1 inline-flex h-6 items-center gap-1 text-xs text-accent hover:underline" @click="leave(t.id, t.taskId)">
              <Fa :icon="faListCheck" /> View task log
            </button>
          </div>
          <button type="button" class="-m-1 flex size-6 items-center justify-center text-fg-subtle hover:text-fg" aria-label="Dismiss" @click="leave(t.id)"><Fa :icon="faXmark" /></button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.18s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
