<script setup lang="ts">
/** Where the VM may run: anywhere, one node, or nodes with given labels — and, on Ceph, whether a pin is strict. */
import { computed, ref } from 'vue'
import { faLocationDot, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { useInventory } from '@/plugins/core/inventory'
import { useWatch } from '@/stores/watch'
import { liveInstance, nodeReady, schedulableForVms } from '@/util/kubevirt'
import { useSaving } from './saving'
import { updateVm } from './update'
import { HOST, cephOnly, hasHostPin, hostPins, isSoft, placementPatch, strictPlacement } from './placement'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()
const storageClasses = useWatch({ apiVersion: 'storage.k8s.io/v1', resource: 'storageclasses' })

// Edit the strict placement; soft placement is applied on top when saving.
const strict = computed(() => strictPlacement(props.ctx.object))
const mode = ref<'any' | 'node' | 'labels'>('any')
const node = ref('')
const pairs = ref<Array<{ key: string; value: string }>>([])
const soft = ref(false)

/** What this dialog sets, as it is now. */
const defined = () => JSON.stringify([strict.value.nodeSelector, isSoft(props.ctx.object)])
let opened = defined()

const current = Object.entries(strict.value.nodeSelector ?? {})
if (current.length) mode.value = current.length === 1 && current[0][0] === HOST ? 'node' : 'labels'
node.value = strict.value.nodeSelector?.[HOST] ?? ''
pairs.value = mode.value === 'labels' ? current.map(([key, value]) => ({ key, value })) : [{ key: '', value: '' }]
soft.value = isSoft(props.ctx.object)

const labels = computed(() => Object.fromEntries(pairs.value.filter((p) => p.key.trim()).map((p) => [p.key.trim(), p.value.trim()])))
const matching = computed(() => inv.nodes.filter((n) => Object.entries(labels.value).every(([k, v]) => n.metadata.labels?.[k] === v)).map((n) => n.metadata.name))
const known = computed(() => new Set(inv.nodes.map((n) => n.metadata.name)))
const choices = computed(() => {
  const nodes = inv.nodes.filter(schedulableForVms).map((n) => ({ name: n.metadata.name, note: !nodeReady(n) ? ' (offline)' : n.spec?.unschedulable ? ' (in maintenance)' : '' }))
  return node.value && !nodes.some((n) => n.name === node.value) ? [{ name: node.value, note: known.value.has(node.value) ? ' (cannot run VMs)' : ' (not in the cluster)' }, ...nodes] : nodes
})
/** Hostnames the required node affinity pins to, which this dialog does not edit but soft placement covers. */
const affinityPins = computed(() => hostPins(strict.value))
const ceph = computed(() => cephOnly(props.ctx.object, inv.pvcs, storageClasses.items.value))
const selector = computed<Record<string, string> | null>(() => {
  if (mode.value === 'node') return node.value ? { [HOST]: node.value } : null
  return mode.value === 'labels' && Object.keys(labels.value).length ? labels.value : null
})
const pinned = computed(() => hasHostPin({ nodeSelector: selector.value, nodeAffinity: strict.value.nodeAffinity }))
// A pending instance was made from the old rules; it has to be recreated to use the new ones.
const pendingInstance = computed(() => {
  const vmi = props.ctx.related.vmi
  return liveInstance(vmi) && vmi?.status?.phase !== 'Running'
})

const { busy, error, saving } = useSaving()
const moved = ref(false)
const addButton = ref<HTMLElement | null>(null)

function removePair(index: number) {
  pairs.value.splice(index, 1)
  addButton.value!.focus()
}

async function save() {
  moved.value = defined() !== opened
  opened = defined()
  if (moved.value) return
  const saved = await saving(async () => {
    if (mode.value === 'node' && !node.value) throw new Error('Choose a node')
    if (mode.value === 'labels' && pairs.value.some((p) => !p.key.trim() && p.value.trim())) throw new Error('A label needs a name before the =')
    if (soft.value && pinned.value && !ceph.value.ok) throw new Error(`Soft placement needs every disk on Ceph: ${ceph.value.reason}`)
    // Built from the VM as it is now, so an affinity edited elsewhere is kept.
    await updateVm(props.ctx, (vm) => placementPatch(vm, { nodeSelector: selector.value, nodeAffinity: strictPlacement(vm).nodeAffinity }, soft.value && pinned.value))
  })
  if (saved) emit('close', true)
}
</script>

<template>
  <Modal title="Node placement" :icon="faLocationDot" width="540px" :closable="!busy" @close="emit('close')">
    <div class="space-y-3">
      <fieldset class="space-y-3">
        <legend class="sr-only">Where it may run</legend>
        <label class="flex items-center gap-2"><input v-model="mode" type="radio" value="any" class="accent-[var(--accent)]" /> Any node the scheduler picks</label>
        <label class="flex items-center gap-2"><input v-model="mode" type="radio" value="node" class="accent-[var(--accent)]" /> Pin to one node</label>
        <div v-if="mode === 'node'" class="pl-6">
          <Field v-slot="bind" label="Node" :hint="choices.length ? 'A pinned VM cannot live-migrate and stays down if its node does.' : 'There are no nodes to choose from. You may not be allowed to list them.'">
            <select v-bind="bind" v-model="node" class="input">
              <option value="" disabled>Choose a node…</option>
              <option v-for="n in choices" :key="n.name" :value="n.name">{{ n.name }}{{ n.note }}</option>
            </select>
          </Field>
        </div>
        <label class="flex items-center gap-2"><input v-model="mode" type="radio" value="labels" class="accent-[var(--accent)]" /> Nodes with these labels</label>
        <div v-if="mode === 'labels'" class="space-y-1.5 pl-6">
          <div v-for="(pair, i) in pairs" :key="i" class="flex items-center gap-1.5">
            <input v-model="pair.key" class="input mono min-w-0" :aria-label="`Label ${i + 1}, name`" placeholder="topology.kubernetes.io/zone" autocomplete="off" spellcheck="false" />
            <span class="text-fg-subtle">=</span>
            <input v-model="pair.value" class="input mono min-w-0" :aria-label="`Label ${i + 1}, value`" placeholder="value" autocomplete="off" spellcheck="false" />
            <button type="button" class="btn btn-ghost btn-sm" :aria-label="`Remove label ${pair.key || i + 1}`" @click="removePair(i)"><Fa :icon="faXmark" /></button>
          </div>
          <button ref="addButton" type="button" class="btn btn-sm" @click="pairs.push({ key: '', value: '' })"><Fa :icon="faPlus" /> Label</button>
          <p class="text-xs text-fg-muted" aria-live="polite">Matches now: {{ matching.length ? matching.join(', ') : 'no node' }}</p>
        </div>
      </fieldset>
      <p v-if="affinityPins.length" class="text-xs text-fg-muted">
        Its affinity also limits it to {{ affinityPins.map((h) => (known.has(h) ? h : `${h} (not in the cluster)`)).join(', ') }}. Change that under Options → Affinity.
      </p>

      <div class="border-t border-line pt-3">
        <label class="flex items-start gap-2">
          <input v-model="soft" type="checkbox" class="mt-1 accent-[var(--accent)]" :disabled="!ceph.ok && !soft" />
          <span>
            <span :class="ceph.ok || soft ? '' : 'text-fg-muted'">When its pinned node cannot take it, start it on any other node its rules allow</span>
            <span class="block text-xs text-fg-muted">
              The pin becomes a preference: it still runs on {{ [selector?.[HOST], ...affinityPins].filter(Boolean).join(' / ') || 'its pinned node' }} when that node is up and has room. Other rules, such as labels and exclusions, still apply.
              {{ ceph.ok ? 'Every disk is on Ceph, so any node can open them.' : `Unavailable: ${ceph.reason}.` }}
            </span>
          </span>
        </label>
        <p v-if="soft && !pinned" class="mt-1 pl-6 text-xs text-fg-muted">There is no node pin to soften, so this has no effect until one is set.</p>
      </div>

      <Notice v-if="pendingInstance" kind="info">This VM has a start pending under the old rules. Stop it and start it again for the new placement to apply.</Notice>
      <Notice v-if="moved" kind="warning" title="Somebody else changed this while it was open" role="alert">
        It is now {{ strict.nodeSelector ? Object.entries(strict.nodeSelector).map(([k, v]) => `${k}=${v}`).join(', ') : 'any node' }}. Press Save again to replace that with yours.
      </Notice>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy" @click="save">{{ busy ? 'Saving…' : 'Save' }}</button>
    </template>
  </Modal>
</template>
