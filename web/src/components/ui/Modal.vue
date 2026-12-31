<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUpdated, ref, useId } from 'vue'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { modalClosed, modalOpened } from '@/services/dialogs'

const props = withDefaults(
  defineProps<{
    title: string
    icon?: IconDefinition
    width?: string
    /** Fill most of the viewport — for editors and consoles. */
    large?: boolean
    closable?: boolean
  }>(),
  { width: '560px', closable: true },
)
const emit = defineEmits<{ close: [] }>()

const titleId = useId()
const host = ref<HTMLDialogElement | null>(null)

const FIELD = 'input:not([disabled]):not([type=hidden]):not(.hidden), select:not([disabled]), textarea:not([disabled])'

onMounted(() => {
  const el = host.value!
  el.showModal()
  modalOpened(el)
  // The browser would focus the X. Start on what the dialog asks for first, or
  // else on its first button (Cancel).
  if (!el.querySelector('[autofocus]')) {
    const first = el.querySelector<HTMLElement>(`[data-modal-body] :is(${FIELD})`) ?? el.querySelector<HTMLElement>('footer button:not([disabled])')
    first?.focus()
  }
})
// Text that is longer than the card and has nothing in it to focus is still
// scrolled by keyboard.
const body = ref<HTMLElement | null>(null)
const scrolls = ref(false)
function measure() {
  const el = body.value!
  scrolls.value = el.scrollHeight > el.clientHeight && !el.querySelector(`:is(${FIELD}), button, a[href], [tabindex]`)
}
onMounted(() => {
  measure()
  window.addEventListener('resize', measure)
})
onUpdated(measure)
onBeforeUnmount(() => window.removeEventListener('resize', measure))

// Closing, not only removing: that is what gives focus back to the opener.
onBeforeUnmount(() => {
  modalClosed(host.value!)
  host.value!.close()
})

/** Something was typed or ticked: a click that misses the card must not throw it away. */
const touched = ref(false)

function onBeside(event: MouseEvent) {
  // The second half of a double click on what opened the dialog lands here too.
  if (props.closable && !touched.value && event.detail < 2) emit('close')
}

/** Escape. The parent decides: it takes the dialog away, or keeps it. */
function onCancel(event: Event) {
  event.preventDefault()
  // `cancel` bubbles from a file input inside the dialog too.
  if (event.target === host.value && props.closable) emit('close')
}

/**
 * The browser closed it by itself, as Chrome may on a second Escape in a row,
 * whatever became of the first. It opens again, and the parent decides.
 */
function onNativeClose() {
  if (!host.value) return
  host.value.showModal()
  if (props.closable) emit('close')
}
</script>

<template>
  <dialog
    ref="host"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    class="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-center justify-center bg-black/50 p-4 text-fg backdrop:bg-transparent open:flex"
    @cancel="onCancel"
    @close="onNativeClose"
    @input="touched = true"
    @mousedown.self="onBeside"
  >
    <div class="card flex max-h-[92dvh] flex-col shadow-2xl shadow-black/40" :style="large ? { width: 'min(1200px, 96vw)', height: '86dvh' } : { width: `min(${width}, 100%)` }">
      <header class="flex min-h-10 shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
        <Fa v-if="icon" :icon="icon" class="text-accent" />
        <h2 :id="titleId" class="min-w-0 flex-1 text-[13px] font-semibold break-words">{{ title }}</h2>
        <slot name="header-extra" />
        <button v-if="closable" type="button" class="btn btn-ghost btn-sm" aria-label="Close" @click="emit('close')">
          <Fa :icon="faXmark" />
        </button>
      </header>
      <div ref="body" data-modal-body :tabindex="scrolls ? 0 : undefined" class="min-h-0 flex-1 overflow-auto" :class="large ? '' : 'p-4'">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="flex shrink-0 flex-wrap items-center justify-end gap-2 rounded-b-lg border-t border-line bg-surface-2 px-3 py-2">
        <slot name="footer" />
      </footer>
    </div>
  </dialog>
</template>
