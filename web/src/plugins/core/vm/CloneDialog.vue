<script setup lang="ts">
/** Clone a VM, disks and all, into a new VM in the same namespace. */
import { computed, ref, useId } from 'vue'
import { faClone } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { gateway } from '@/api/gateway'
import { useCluster } from '@/stores/cluster'
import { useInventory } from '@/plugins/core/inventory'
import { openTaskLog } from '@/services/dialogs'
import { liveInstance } from '@/util/kubevirt'
import { useSaving } from './saving'
import { joinedName, validName } from './spec'
import { SNAPSHOT_GATE_OFF, explainGateError, useFeatureGate } from './featureGates'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const cluster = useCluster()
const inv = useInventory()
const gate = useFeatureGate('Snapshot')
const formId = useId()

const target = ref(joinedName(props.ctx.name, 'clone'))
const copyLabels = ref(true)
const copyAnnotations = ref(true)
const { busy, error, saving } = useSaving()

const running = computed(() => liveInstance(props.ctx.related.vmi))
const problem = computed(() => validName(target.value) ?? (inv.vms.some((v) => v.metadata.namespace === props.ctx.namespace && v.metadata.name === target.value) ? 'A VM with that name already exists' : null))
const ready = computed(() => !busy.value && !problem.value && gate.value !== false)

async function clone() {
  if (!ready.value) return
  const started = await saving(async () => {
    const result = await gateway.call<{ task: string }>('vm.clone', {
      namespace: props.ctx.namespace,
      name: props.ctx.name,
      target: target.value,
      apiVersion: cluster.versionFor('clone.kubevirt.io', 'virtualmachineclones') ?? undefined,
      labelFilters: copyLabels.value ? ['*'] : ['!*'],
      annotationFilters: copyAnnotations.value ? ['*'] : ['!*'],
    })
    openTaskLog(result.task)
  })
  if (started) emit('close', true)
}
</script>

<template>
  <Modal title="Clone VM" :icon="faClone" width="500px" :closable="!busy" @close="emit('close')">
    <form :id="formId" class="space-y-3" @submit.prevent="clone">
      <dl class="kv">
        <dt>Source</dt>
        <dd class="break-words">{{ ctx.namespace }}/{{ ctx.name }}</dd>
        <dt>Namespace</dt>
        <dd>{{ ctx.namespace }}</dd>
      </dl>
      <Field v-slot="bind" label="Name of the new VM" :error="problem">
        <input v-bind="bind" v-model="target" class="input mono" autocomplete="off" spellcheck="false" />
      </Field>
      <label class="flex items-center gap-2"><input v-model="copyLabels" type="checkbox" class="accent-[var(--accent)]" /> Copy labels and tags</label>
      <label class="flex items-center gap-2"><input v-model="copyAnnotations" type="checkbox" class="accent-[var(--accent)]" /> Copy annotations and notes</label>
      <p class="text-xs text-fg-muted">A full clone: every disk is copied (a CSI clone where the storage supports it). MAC addresses and the SMBIOS serial are regenerated.</p>
      <Notice v-if="gate === false" kind="error" title="Cloning is switched off">{{ SNAPSHOT_GATE_OFF }}</Notice>
      <Notice v-if="running" kind="warning">The VM is running. Cloning a running VM needs snapshot-capable storage; stop it first for a reliable copy.</Notice>
      <Notice v-if="error" kind="error" role="alert">{{ explainGateError(error) }}</Notice>
    </form>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="submit" :form="formId" class="btn btn-primary" :disabled="!ready">{{ busy ? 'Starting…' : 'Clone' }}</button>
    </template>
  </Modal>
</template>
