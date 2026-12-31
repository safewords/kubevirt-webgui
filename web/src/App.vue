<script setup lang="ts">
import { ref, watch } from 'vue'
import { faPlugCircleXmark } from '@fortawesome/free-solid-svg-icons'
import DialogHost from '@/components/ui/DialogHost.vue'
import { gateway } from '@/api/gateway'

// Only complain once the socket has had a fair chance to connect.
const lost = ref(false)
watch(
  () => gateway.state.value === 'open',
  (open, _, onCleanup) => {
    lost.value = false
    if (open) return
    const timer = setTimeout(() => (lost.value = true), gateway.hello.value ? 1500 : 4000)
    onCleanup(() => clearTimeout(timer))
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex h-full flex-col">
    <div role="status">
      <p v-if="lost" class="flex items-center justify-center gap-2 bg-bad px-3 py-1.5 text-[13px] font-medium text-bad-fg">
        <Fa :icon="faPlugCircleXmark" />
        <span v-if="gateway.hello.value">Connection to the server lost. Reconnecting…</span>
        <span v-else class="min-w-0 break-words">Cannot reach the server at {{ gateway.url() }}. Trying again. Check that WebSockets are allowed between this browser and the server.</span>
      </p>
    </div>
    <div class="min-h-0 flex-1 overflow-auto"><RouterView /></div>
  </div>
  <DialogHost />
</template>
