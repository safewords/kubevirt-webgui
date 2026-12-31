<script setup lang="ts">
/** A labelled form control, Proxmox-style: label on the left, control on the right. Used as `Field` is: `v-bind` the slot's props to the control. */
import { useId } from 'vue'

defineProps<{ label: string; hint?: string | null; error?: string | null; required?: boolean; wide?: boolean }>()
const id = useId()
</script>

<template>
  <div class="grid items-start gap-x-3 gap-y-1" :class="wide ? 'grid-cols-1' : 'sm:grid-cols-[150px_minmax(0,1fr)]'">
    <label class="pt-1.5 text-fg-muted" :for="id">
      {{ label }}<span v-if="required" class="text-accent" aria-hidden="true">*</span>
    </label>
    <div class="min-w-0">
      <slot :id="id" :aria-describedby="error || hint ? `${id}-note` : undefined" :aria-invalid="error ? true : undefined" />
      <p v-if="error" :id="`${id}-note`" class="mt-1 text-xs text-bad">{{ error }}</p>
      <p v-else-if="hint" :id="`${id}-note`" class="mt-1 text-xs text-fg-subtle">{{ hint }}</p>
    </div>
  </div>
</template>
