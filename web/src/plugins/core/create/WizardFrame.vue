<script setup lang="ts" generic="Step extends string">
/**
 * The frame of a wizard, as Proxmox draws it: the steps on the left (above, on
 * a phone), the step's form, and Cancel, Back and Next below. A step with a
 * problem is marked, and going to a step moves the focus to it.
 */
import { computed, nextTick, ref, watch } from 'vue'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faChevronLeft, faChevronRight, faCircleExclamation } from '@fortawesome/free-solid-svg-icons'
import Modal from '@/components/ui/Modal.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  title: string
  icon: IconDefinition
  steps: ReadonlyArray<{ id: Step; title: string; icon: IconDefinition }>
  /** The steps to mark as having a problem. */
  marked: readonly string[]
  /** Steps that cannot be opened yet. */
  locked?: readonly string[]
  /** Something is being created: the dialog stays until it is known how that went. */
  busy?: boolean
}>()
const emit = defineEmits<{ leave: [] }>()
const step = defineModel<Step>({ required: true })

const index = computed(() => props.steps.findIndex((s) => s.id === step.value))
const current = computed(() => props.steps[index.value])
const following = computed(() => props.steps[index.value + 1])
const place = computed(() => `Step ${index.value + 1} of ${props.steps.length}`)

const body = ref<HTMLElement | null>(null)
watch(step, async () => {
  await nextTick()
  body.value!.scrollTop = 0
  body.value!.focus({ preventScroll: true })
})
</script>

<template>
  <Modal :title="title" :icon="icon" large :closable="!busy" @close="emit('leave')">
    <div class="flex h-full min-h-0 flex-col sm:flex-row" v-bind="$attrs">
      <nav aria-label="Steps" class="flex shrink-0 border-b border-line bg-surface-1 sm:block sm:w-44 sm:border-r sm:border-b-0 sm:py-2">
        <button
          v-for="s in steps"
          :key="s.id"
          type="button"
          class="relative flex h-9 flex-1 items-center justify-center gap-2.5 text-left disabled:opacity-40 sm:w-full sm:justify-start sm:px-3"
          :class="step === s.id ? 'bg-selection font-medium shadow-[inset_0_-3px_0_var(--accent)] sm:shadow-[inset_3px_0_0_var(--accent)]' : 'text-fg-muted hover:bg-surface-3 hover:text-fg'"
          :aria-current="step === s.id ? 'step' : undefined"
          :disabled="locked?.includes(s.id)"
          :title="s.title"
          @click="step = s.id"
        >
          <Fa :icon="s.icon" class="w-4" :class="step === s.id ? 'text-accent' : ''" />
          <span class="sr-only sm:not-sr-only sm:flex-1">{{ s.title }}</span>
          <template v-if="marked.includes(s.id)">
            <Fa :icon="faCircleExclamation" class="absolute top-0.5 right-0.5 text-xs text-bad sm:static sm:text-base" />
            <span class="sr-only">needs attention</span>
          </template>
        </button>
      </nav>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref="body" role="group" tabindex="-1" :aria-label="`${current.title}, ${place.toLowerCase()}`" class="min-h-0 flex-1 overflow-auto p-3 outline-none sm:p-5">
          <h3 class="mb-3 font-semibold sm:hidden">{{ current.title }}</h3>
          <slot />
        </div>
        <footer class="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface-2 px-4 py-2.5">
          <slot name="status"><span class="text-xs text-fg-subtle">{{ place }}</span></slot>
          <button type="button" class="btn ml-auto" :disabled="busy" @click="emit('leave')">Cancel</button>
          <button type="button" class="btn" :disabled="index === 0 || busy" @click="step = steps[index - 1].id"><Fa :icon="faChevronLeft" /> Back</button>
          <button v-if="following" type="button" class="btn btn-primary" :disabled="locked?.includes(following.id)" @click="step = following.id">Next <Fa :icon="faChevronRight" /></button>
          <slot v-else name="finish" />
        </footer>
      </div>
    </div>
  </Modal>
</template>
