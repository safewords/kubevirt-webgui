<script setup lang="ts">
import { computed, ref } from 'vue'
import { faDisplay, faTerminal } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import VncConsole from '@/components/console/VncConsole.vue'
import SerialConsole from '@/components/console/SerialConsole.vue'
import Notice from '@/components/ui/Notice.vue'
import { templateSpec } from '@/util/kubevirt'

const props = defineProps<{ ctx: ObjectContext }>()
const running = computed(() => props.ctx.related.vmi?.status?.phase === 'Running')
const devices = computed(() => templateSpec(props.ctx.related.vmi ?? props.ctx.object).domain?.devices)
const hasGraphics = computed(() => devices.value?.autoattachGraphicsDevice !== false)
const hasSerial = computed(() => devices.value?.autoattachSerialConsole !== false)

const wanted = ref<'vnc' | 'serial'>('vnc')
/** The one asked for, unless the VM has only the other. */
const mode = computed(() => (wanted.value === 'vnc' ? (hasGraphics.value ? 'vnc' : 'serial') : hasSerial.value ? 'serial' : 'vnc'))
</script>

<template>
  <div class="flex h-full min-h-[480px] flex-col">
    <div role="group" aria-label="Console" class="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-line bg-surface-1 px-2">
      <button type="button" class="btn btn-sm" :class="mode === 'vnc' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="mode === 'vnc'" :disabled="!hasGraphics" @click="wanted = 'vnc'"><Fa :icon="faDisplay" /> noVNC</button>
      <button type="button" class="btn btn-sm" :class="mode === 'serial' ? 'bg-surface-3' : 'btn-ghost'" :aria-pressed="mode === 'serial'" :disabled="!hasSerial" @click="wanted = 'serial'"><Fa :icon="faTerminal" /> Serial (xterm.js)</button>
    </div>
    <div v-if="!running" class="p-4">
      <Notice kind="info" title="The VM is not running">Start it to open a console.</Notice>
    </div>
    <div v-else-if="!hasGraphics && !hasSerial" class="p-4">
      <Notice kind="info" title="This VM has no console">It has neither a graphics device nor a serial console. Hardware → Display adds them.</Notice>
    </div>
    <div v-else class="min-h-0 flex-1">
      <component :is="mode === 'vnc' ? VncConsole : SerialConsole" :key="`${mode}-${ctx.related.vmi!.metadata.uid}`" :namespace="ctx.namespace!" :name="ctx.name" />
    </div>
  </div>
</template>
