<script setup lang="ts">
/** Live-migrate a VM, to a chosen node or wherever the scheduler prefers. */
import { computed, ref } from 'vue'
import { faArrowRightArrowLeft, faCircleCheck, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { vmApi } from '@/api/k8s'
import { useInventory } from '@/plugins/core/inventory'
import { openTaskLog } from '@/services/dialogs'
import { can } from '@/stores/access'
import { condition, nodeReady, schedulableForVms, vmState } from '@/util/kubevirt'
import { bytes, quantity } from '@/util/format'
import { affinityAllows } from './placement'
import { useSaving } from './saving'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()

const vmi = computed(() => props.ctx.related.vmi)
const source = computed(() => vmi.value?.status?.nodeName ?? '')
const migratable = computed(() => condition(vmi.value, 'LiveMigratable'))
const { busy, error, saving } = useSaving()

/** Why it cannot be moved at this moment, whatever the node. */
const notNow = computed(() => {
  const state = vmState(props.ctx.object, vmi.value)
  if (state === 'running') return null
  return state === 'migrating' ? 'It is being migrated already. Wait for that to end, or cancel it on the Migrations panel.' : `Only a running VM can be migrated, and this one is ${state}.`
})

// The CPU the guest was started with pins where it can go: `host-model` (the
// default) and `host-passthrough` need a node with the source's host CPU; a
// named model needs a node that supports that model.
const cpuModel = computed<string>(() => vmi.value?.spec?.domain?.cpu?.model ?? 'host-model')
const hostCpu = computed(() => ['host-model', 'host-passthrough'].includes(cpuModel.value))
const labelsWith = (n: KObject | undefined, prefix: string) => Object.keys(n?.metadata.labels ?? {}).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))
const hostModel = (n: KObject | undefined): string | undefined => labelsWith(n, 'host-model-cpu.node.kubevirt.io/')[0]
const sourceHostModel = computed(() => hostModel(inv.nodes.find((n) => n.metadata.name === source.value)))

function cpuIncompatible(n: KObject): string | null {
  if (!hostCpu.value) return labelsWith(n, 'cpu-model.node.kubevirt.io/').includes(cpuModel.value) ? null : `does not support CPU model ${cpuModel.value}`
  const model = hostModel(n)
  return sourceHostModel.value && model && model !== sourceHostModel.value ? `different host CPU (${model} ≠ ${sourceHostModel.value})` : null
}

/** CPU models every VM-capable node supports: what to pick for a VM that should migrate anywhere. */
const commonModels = computed(() => {
  const sets = inv.nodes.filter((n) => nodeReady(n) && schedulableForVms(n)).map((n) => labelsWith(n, 'cpu-model.node.kubevirt.io/'))
  return sets.length < 2 ? [] : sets[0].filter((m) => sets.every((s) => s.includes(m))).sort()
})

type Blocked = { by: 'node' | 'placement' | 'cpu'; reason: string }

/** Why the scheduler would not put this guest on a node. It goes by the rules the guest was started with. */
function blocked(n: KObject): Blocked | null {
  if (!nodeReady(n)) return { by: 'node', reason: 'offline' }
  if (n.spec?.unschedulable) return { by: 'node', reason: 'in maintenance' }
  if (!schedulableForVms(n)) return { by: 'node', reason: 'cannot run VMs' }
  const { nodeSelector, affinity } = vmi.value?.spec ?? {}
  if (Object.entries(nodeSelector ?? {}).some(([k, v]) => n.metadata.labels?.[k] !== v)) return { by: 'placement', reason: "excluded by the VM's node selector" }
  if (!affinityAllows(affinity?.nodeAffinity, n)) return { by: 'placement', reason: "excluded by the VM's affinity" }
  const reason = cpuIncompatible(n)
  return reason ? { by: 'cpu', reason } : null
}

const candidates = computed(() =>
  inv.nodes
    .filter((n) => n.metadata.name !== source.value)
    .map((n) => ({
      name: n.metadata.name,
      guests: inv.vmis.filter((v) => v.status?.nodeName === n.metadata.name).length,
      memory: quantity(n.status?.allocatable?.memory),
      blocked: blocked(n),
    })),
)
const noCompatibleNode = computed(() => candidates.value.length > 0 && candidates.value.every((c) => c.blocked))
const blockedBy = (by: Blocked['by']) => candidates.value.some((c) => c.blocked?.by === by)

const target = ref('')
/** The chosen node was fine when it was chosen. */
const targetLost = computed(() => {
  if (!target.value) return null
  const node = candidates.value.find((c) => c.name === target.value)
  if (!node) return source.value === target.value ? 'the VM is there already' : 'it is no longer in the cluster'
  return node.blocked?.reason ?? null
})

async function migrate() {
  if (await saving(async () => openTaskLog((await vmApi.migrate(props.ctx.namespace!, props.ctx.name, target.value || undefined)).task))) emit('close', true)
}
</script>

<template>
  <Modal :title="`Migrate ${ctx.name}`" :icon="faArrowRightArrowLeft" width="560px" :closable="!busy" @close="emit('close')">
    <div class="space-y-3">
      <dl class="kv">
        <dt>Virtual machine</dt>
        <dd class="break-words">{{ ctx.namespace }}/{{ ctx.name }}</dd>
        <dt>Source node</dt>
        <dd>{{ source || '—' }}</dd>
        <dt>Mode</dt>
        <dd>Online (live): the guest keeps running</dd>
        <dt>CPU model</dt>
        <dd>{{ cpuModel }}<span v-if="sourceHostModel && hostCpu" class="text-fg-muted"> (host CPU {{ sourceHostModel }})</span></dd>
        <dt>Live migratable</dt>
        <dd>
          <span v-if="migratable?.status === 'True'" class="text-ok"><Fa :icon="faCircleCheck" /> yes</span>
          <span v-else-if="migratable" class="text-warn"><Fa :icon="faTriangleExclamation" /> no{{ migratable.reason ? ` (${migratable.reason})` : '' }}</span>
          <span v-else class="text-fg-muted">not known yet</span>
        </dd>
      </dl>
      <Notice v-if="notNow" kind="warning">{{ notNow }}</Notice>
      <template v-else>
        <Notice v-if="migratable && migratable.status !== 'True'" kind="warning">{{ migratable.message || 'KubeVirt reports this VM cannot be live-migrated; the migration will fail.' }}</Notice>
        <Notice v-if="noCompatibleNode" kind="warning" title="No node can take this VM">
          Every other node is ruled out, so the migration would sit unschedulable and fail.
          <template v-if="blockedBy('placement')"> The VM's own rules keep it off some nodes (Options → Node placement and Affinity).</template>
          <template v-if="blockedBy('cpu')">
            Some nodes have a different CPU.
            <template v-if="commonModels.length">Give the VM a CPU model all nodes support (Hardware → Processors), such as <span class="mono text-fg">{{ commonModels.slice(-3).join(', ') }}</span>, and restart it.</template>
          </template>
        </Notice>
      </template>
      <fieldset>
        <legend class="label">Target node</legend>
        <div class="overflow-hidden rounded-md border border-line">
          <label class="flex min-h-8 cursor-pointer items-center gap-2.5 border-b border-line/60 px-2.5 py-1 last:border-b-0 hover:bg-surface-2">
            <input v-model="target" type="radio" value="" class="accent-[var(--accent)]" />
            <span class="flex-1">Automatic: the scheduler chooses</span>
          </label>
          <label
            v-for="node in candidates"
            :key="node.name"
            class="flex min-h-8 flex-wrap items-center gap-x-2.5 border-b border-line/60 px-2.5 py-1 last:border-b-0"
            :class="node.blocked ? 'text-fg-muted' : 'cursor-pointer hover:bg-surface-2'"
          >
            <input v-model="target" type="radio" :value="node.name" :disabled="!!node.blocked" class="accent-[var(--accent)]" />
            <span class="min-w-0 flex-1 break-words">{{ node.name }}</span>
            <span class="text-xs">{{ node.blocked?.reason ?? `${node.guests} guest${node.guests === 1 ? '' : 's'} · ${bytes(node.memory, 0)}` }}</span>
          </label>
        </div>
      </fieldset>
      <p v-if="!candidates.length" class="text-xs text-fg-muted">
        {{ can({ verb: 'list', group: '', resource: 'nodes' }) === false ? 'You may not list the nodes, so one cannot be chosen here.' : 'The cluster has no other node to move it to.' }}
      </p>
      <Notice v-if="targetLost" kind="warning" role="alert">{{ target }} cannot take it any more: {{ targetLost }}. Choose another node.</Notice>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !!notNow || !!targetLost" @click="migrate">{{ busy ? 'Starting…' : 'Migrate' }}</button>
    </template>
  </Modal>
</template>
