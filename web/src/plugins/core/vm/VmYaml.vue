<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import ResourceYaml from '@/components/common/ResourceYaml.vue'
import { vNamed } from './yaml'

const props = defineProps<{ ctx: ObjectContext }>()
const wanted = ref<'vm' | 'vmi'>('vm')
const vmi = computed(() => props.ctx.related.vmi)
/** An instance can be without a VM, and is gone when the VM stops. */
const standalone = computed(() => !props.ctx.object && !!vmi.value)
const which = computed(() => (standalone.value || (wanted.value === 'vmi' && vmi.value) ? 'vmi' : 'vm'))
</script>

<template>
  <div class="flex h-full flex-col gap-2 p-3">
    <div role="group" aria-label="Document" class="flex flex-wrap gap-1">
      <button type="button" class="btn btn-sm" :class="which === 'vm' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="which === 'vm'" :disabled="standalone" @click="wanted = 'vm'">VirtualMachine</button>
      <button type="button" class="btn btn-sm" :class="which === 'vmi' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="which === 'vmi'" :disabled="!vmi" @click="wanted = 'vmi'">VirtualMachineInstance</button>
    </div>
    <!-- Only hidden while the other is shown: it may hold an edit. -->
    <div v-if="!standalone" v-show="which === 'vm'" v-named="`VirtualMachine ${ctx.name} as YAML`" class="min-h-0 flex-1"><ResourceYaml :object="ctx.object" /></div>
    <div v-if="which === 'vmi'" v-named="`VirtualMachineInstance ${ctx.name} as YAML`" class="min-h-0 flex-1"><ResourceYaml :object="vmi!" readonly /></div>
  </div>
</template>
