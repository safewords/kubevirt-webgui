<script setup lang="ts">
/** Take a snapshot of a VM. */
import { computed, ref, useId } from 'vue'
import { faCamera } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { vmApi } from '@/api/k8s'
import { useCluster } from '@/stores/cluster'
import { condition } from '@/util/kubevirt'
import { dateTime } from '@/util/format'
import { openTaskLog } from '@/services/dialogs'
import { useSaving } from './saving'
import { joinedName, validName } from './spec'
import { SNAPSHOT_GATE_OFF, explainGateError, useFeatureGate } from './featureGates'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const cluster = useCluster()
const formId = useId()

const name = ref(joinedName(props.ctx.name, dateTime(Date.now()).replace(/\D/g, '').slice(0, 12)))
const description = ref('')
const { busy, error, saving } = useSaving()

const running = computed(() => props.ctx.related.vmi?.status?.phase === 'Running')
const agent = computed(() => condition(props.ctx.related.vmi, 'AgentConnected')?.status === 'True')
const volumes = computed<any[]>(() => props.ctx.object?.status?.volumeSnapshotStatuses ?? [])
const included = computed(() => volumes.value.filter((s) => s.enabled))
const unsupported = computed(() => volumes.value.filter((s) => !s.enabled))
const csiSnapshots = computed(() => cluster.has('snapshot.storage.k8s.io'))
const gate = useFeatureGate('Snapshot')
const problem = computed(() => validName(name.value))
const ready = computed(() => !busy.value && !problem.value && gate.value !== false)

async function take() {
  if (!ready.value) return
  const taken = await saving(async () => {
    const apiVersion = cluster.versionFor('snapshot.kubevirt.io', 'virtualmachinesnapshots') ?? undefined
    openTaskLog((await vmApi.snapshot(props.ctx.namespace!, props.ctx.name, name.value, description.value.trim() || undefined, apiVersion)).task)
  })
  if (taken) emit('close', true)
}
</script>

<template>
  <Modal :title="`Take a snapshot of ${ctx.name}`" :icon="faCamera" width="520px" :closable="!busy" @close="emit('close')">
    <form :id="formId" class="space-y-3" @submit.prevent="take">
      <Field v-slot="bind" label="Name" :error="problem">
        <input v-bind="bind" v-model="name" class="input mono" autocomplete="off" spellcheck="false" />
      </Field>
      <Field v-slot="bind" label="Description">
        <textarea v-bind="bind" v-model="description" class="input h-20" placeholder="Before the kernel upgrade…" />
      </Field>
      <Notice v-if="gate === false" kind="error" title="Snapshots are switched off">{{ SNAPSHOT_GATE_OFF }}</Notice>
      <Notice v-if="!csiSnapshots" kind="warning" title="No CSI snapshot support">
        The cluster does not serve snapshot.storage.k8s.io, so persistent disks cannot be captured: they are left out, and the snapshot holds the VM definition and any disks that can be.
      </Notice>
      <Notice v-if="included.length" kind="info" title="Disks captured">
        <span class="mono">{{ included.map((s) => s.name).join(', ') }}</span>: copy-on-write storage snapshots, restored on rollback.
      </Notice>
      <Notice v-if="unsupported.length" kind="info" title="Not included">
        <div v-for="s in unsupported" :key="s.name"><span class="mono">{{ s.name }}</span>: {{ s.reason ?? 'its storage cannot take snapshots' }}</div>
      </Notice>
      <Notice v-if="running" :kind="agent ? 'info' : 'warning'">
        {{ agent ? 'The guest agent will freeze filesystems for a consistent snapshot.' : 'The VM is running without a guest agent: the snapshot is crash-consistent, like pulling the plug.' }}
      </Notice>
      <Notice v-if="error" kind="error" role="alert">{{ explainGateError(error) }}</Notice>
    </form>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="submit" :form="formId" class="btn btn-primary" :disabled="!ready">{{ busy ? 'Starting…' : 'Take snapshot' }}</button>
    </template>
  </Modal>
</template>
