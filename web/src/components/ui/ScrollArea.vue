<script setup lang="ts">
/** A bordered box that scrolls by itself, for a table wider or longer than the screen. A keyboard can reach it to scroll it. */
defineProps<{ label: string }>()
</script>

<template>
  <div role="region" tabindex="0" :aria-label="label" class="relative overflow-auto rounded-md border border-line bg-surface-1">
    <slot />
  </div>
</template>
