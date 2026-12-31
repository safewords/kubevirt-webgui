<script setup lang="ts">
/** A console on its own page, for pop-out windows. */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import VncConsole from '@/components/console/VncConsole.vue'
import SerialConsole from '@/components/console/SerialConsole.vue'
import { usePageTitle } from '@/services/page'

const route = useRoute()
const namespace = computed(() => route.params.namespace as string)
const name = computed(() => route.params.name as string)
const serial = computed(() => route.query.kind === 'serial')
const kind = computed(() => (serial.value ? 'Serial console' : 'noVNC'))

usePageTitle(() => [name.value, kind.value])
</script>

<template>
  <main class="h-full">
    <h1 class="sr-only">{{ kind }} of {{ namespace }}/{{ name }}</h1>
    <component :is="serial ? SerialConsole : VncConsole" :key="`${kind}/${namespace}/${name}`" :namespace="namespace" :name="name" standalone />
  </main>
</template>
