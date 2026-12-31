<script setup lang="ts">
/**
 * A form control with its label above, and a hint or an error below, tied
 * together so a screen reader says them with it:
 *
 *     <Field v-slot="field" label="Name" :error="problem">
 *       <input v-bind="field" v-model="name" class="input" />
 *     </Field>
 */
import { useId } from 'vue'

defineProps<{ label: string; hint?: string | null; error?: string | null; required?: boolean }>()
const id = useId()
</script>

<template>
  <div>
    <label class="label" :for="id">{{ label }}<span v-if="required" class="text-accent" aria-hidden="true">*</span></label>
    <!-- As one object: written out one by one, Vue turns their names into camelCase, which is no attribute. -->
    <slot v-bind="{ id, 'aria-describedby': error || hint ? `${id}-note` : undefined, 'aria-invalid': error ? true : undefined, 'aria-required': required || undefined }" />
    <p v-if="error" :id="`${id}-note`" class="mt-1 text-xs break-words text-bad">{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-note`" class="mt-1 text-xs text-fg-subtle">{{ hint }}</p>
  </div>
</template>
