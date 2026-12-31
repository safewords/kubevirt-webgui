<script setup lang="ts">
/** The resource tree over the page, for a window too narrow to have it beside it. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { modalClosed, modalOpened } from '@/services/dialogs'
import ResourceTree from './ResourceTree.vue'
import { useNarrow } from './viewport'

const emit = defineEmits<{ close: [] }>()
const host = ref<HTMLDialogElement | null>(null)
const route = useRoute()

onMounted(() => {
  host.value!.showModal()
  modalOpened(host.value!)
})
// Closing, not only removing: that is what gives the focus back to the button.
onBeforeUnmount(() => {
  modalClosed(host.value!)
  host.value!.close()
})
watch([() => route.fullPath, useNarrow()], () => emit('close'))
</script>

<template>
  <dialog
    ref="host"
    aria-label="Resources"
    class="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-black/50 text-fg backdrop:bg-transparent"
    @cancel.prevent="emit('close')"
    @mousedown.self="emit('close')"
  >
    <div class="flex h-full w-[min(320px,88vw)] flex-col border-r border-line bg-surface-1 shadow-2xl shadow-black/40">
      <div class="flex h-11 shrink-0 items-center border-b border-line px-3">
        <h2 class="flex-1 text-[13px] font-semibold">Resources</h2>
        <button type="button" class="btn btn-ghost" aria-label="Close" @click="emit('close')"><Fa :icon="faXmark" /></button>
      </div>
      <ResourceTree class="min-h-0 flex-1" @navigate="emit('close')" />
    </div>
  </dialog>
</template>
