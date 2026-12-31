<script setup lang="ts">
import { computed, watch, useId } from 'vue'
import { isDefaultClass, useStorageClasses, useStorageProfiles } from './helpers'

defineOptions({ inheritAttrs: false })
const model = defineModel<string | null>({ default: null })

const { classes, defaultClass } = useStorageClasses()
const { describe } = useStorageProfiles()

// Pick the default once the classes are known, so the choice is explicit.
watch(
  defaultClass,
  (value) => {
    if (!model.value && value) model.value = value
  },
  { immediate: true },
)

const profile = computed(() => describe(model.value ?? defaultClass.value))
const note = useId()
</script>

<template>
  <div>
    <select v-bind="$attrs" v-model="model" class="input" :aria-describedby="[$attrs['aria-describedby'], profile && note].filter(Boolean).join(' ') || undefined">
      <option :value="null">cluster default{{ defaultClass ? ` (${defaultClass})` : '' }}</option>
      <option v-for="sc in classes" :key="sc.metadata.name" :value="sc.metadata.name">
        {{ sc.metadata.name }}{{ isDefaultClass(sc) ? ' (default)' : '' }} · {{ sc.provisioner }}
      </option>
    </select>
    <p v-if="profile" :id="note" class="mt-1 text-xs text-fg-subtle">CDI storage profile: {{ profile }}</p>
  </div>
</template>
