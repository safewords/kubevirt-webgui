<script setup lang="ts">
/** Labels and taints — where a node's scheduling policy lives. */
import { computed, ref } from 'vue'
import { faPlus, faTrash, faTag, faBan, faLock } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { isRpcError } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { can } from '@/stores/access'
import { confirm, run } from '@/services/dialogs'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { count, guestsLoaded, guestsOn, seesEveryGuest } from './guests'

const props = defineProps<{ ctx: ObjectContext }>()
const node = computed(() => props.ctx.object)
const ref_ = computed(() => ({ apiVersion: 'v1', resource: 'nodes', name: props.ctx.name }))
const allowed = computed(() => can({ verb: 'patch', group: '', resource: 'nodes', name: props.ctx.name }))

// Labels written by the kubelet and KubeVirt's node-labeller are overwritten
// on their next pass; editing them by hand only confuses the scheduler.
const MANAGED = /^(kubernetes\.io\/|beta\.kubernetes\.io\/|node\.kubernetes\.io\/|topology\.kubernetes\.io\/|[a-z-]+\.node\.kubevirt\.io\/|kubevirt\.io\/(schedulable|cpumanager|ksm-enabled)$|cpumanager$|feature\.node\.kubernetes\.io\/|node-role\.kubernetes\.io\/control-plane|node-role\.kubernetes\.io\/etcd)/
const showManaged = ref(false)
const filter = ref('')

const labels = computed(() =>
  Object.entries(node.value?.metadata.labels ?? {})
    .map(([key, value]) => ({ key, value, managed: MANAGED.test(key) }))
    .filter((l) => showManaged.value || !l.managed)
    .filter((l) => !filter.value || `${l.key}=${l.value}`.toLowerCase().includes(filter.value.toLowerCase()))
    .sort((a, b) => a.key.localeCompare(b.key)),
)
const hiddenCount = computed(() => Object.keys(node.value?.metadata.labels ?? {}).filter((k) => MANAGED.test(k)).length)
interface Taint {
  key: string
  value?: string
  effect: string
  timeAdded?: string
}
const taints = computed<Taint[]>(() => node.value?.spec?.taints ?? [])

const newKey = ref('')
const newValue = ref('')
const LABEL_KEY = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/
const LABEL_VALUE = /^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/
/** What the API server would refuse, in words. */
function problemOf(key: string, value: string): string | null {
  const [name, prefix = ''] = key.split('/').reverse()
  if (key && (!LABEL_KEY.test(key) || name.length > 63 || prefix.length > 253)) return 'A key is letters, digits, dashes, underscores and dots, 63 at most, starting and ending with a letter or digit. It may have a domain before a slash.'
  if (!LABEL_VALUE.test(value) || value.length > 63) return 'A value is letters, digits, dashes, underscores and dots, 63 at most, starting and ending with a letter or digit.'
  return null
}
const labelProblem = computed(() => problemOf(newKey.value.trim(), newValue.value.trim()))
const labelValid = computed(() => !!newKey.value.trim() && !labelProblem.value)

async function addLabel() {
  if (!labelValid.value) return
  const key = newKey.value.trim()
  const value = newValue.value.trim()
  const done = await run(`Label ${props.ctx.name}`, () => k8s.patch(ref_.value, { metadata: { labels: { [key]: value } } }))
  if (done) {
    newKey.value = ''
    newValue.value = ''
  }
}

async function removeLabel(key: string, managed: boolean) {
  const ok = await confirm({
    title: 'Remove label',
    message: `Remove ${key} from ${props.ctx.name}?${managed ? '\n\nThis label is maintained automatically and will likely be restored.' : ' Workloads that select nodes by it may no longer be scheduled here.'}`,
    confirmText: 'Remove',
    danger: true,
  })
  if (ok) await run(`Remove label ${key}`, () => k8s.patch(ref_.value, { metadata: { labels: { [key]: null } } }))
}

const taintKey = ref('')
const taintValue = ref('')
const taintEffect = ref<'NoSchedule' | 'PreferNoSchedule' | 'NoExecute'>('NoSchedule')
const taintProblem = computed(() => problemOf(taintKey.value.trim(), taintValue.value.trim()))
const taintValid = computed(() => !!taintKey.value.trim() && !taintProblem.value)

/**
 * Taints are one list, replaced as a whole. It is built from the node as it is
 * when it is written, so a taint that somebody else, or Kubernetes itself, set
 * in the meantime stays; a write that comes in between is tried again.
 */
async function changeTaints(change: (now: Taint[]) => Taint[]) {
  for (let attempt = 1; ; attempt++) {
    const live = await k8s.get(ref_.value)
    const next = change(live.spec?.taints ?? [])
    try {
      return await k8s.patch(ref_.value, { metadata: { resourceVersion: live.metadata.resourceVersion }, spec: { taints: next.length ? next : null } })
    } catch (e) {
      if (attempt === 3 || !isRpcError(e) || e.status !== 409) throw e
    }
  }
}
const without = (list: Taint[], taint: Taint) => list.filter((t) => t.key !== taint.key || t.effect !== taint.effect)

const affected = computed(() => {
  if (!guestsLoaded()) return 'The VMs on this node have not been counted yet.'
  return seesEveryGuest() ? `${count(guestsOn(props.ctx.name).length, 'VM')} on this node now.` : 'You may not see every VM on this node.'
})

async function addTaint() {
  if (!taintValid.value) return
  const taint: Taint = { key: taintKey.value.trim(), value: taintValue.value.trim() || undefined, effect: taintEffect.value }
  if (taint.effect === 'NoExecute') {
    const ok = await confirm({
      title: 'Add NoExecute taint',
      message: `A NoExecute taint evicts every pod on ${props.ctx.name} that does not tolerate it. Virtual machines are shut down unless they are migrated first.\n\n${affected.value}`,
      confirmText: 'Add taint',
      danger: true,
    })
    if (!ok) return
  }
  const done = await run(`Taint ${props.ctx.name}`, () => changeTaints((now) => [...without(now, taint), taint]))
  if (done) {
    taintKey.value = ''
    taintValue.value = ''
  }
}

async function removeTaint(taint: Taint) {
  const ok = await confirm({ title: 'Remove taint', message: `Remove ${taint.key}${taint.value ? `=${taint.value}` : ''}:${taint.effect} from ${props.ctx.name}?`, confirmText: 'Remove', danger: true })
  if (!ok) return
  await run(`Remove taint ${taint.key}`, () => changeTaints((now) => without(now, taint)))
}
</script>

<template>
  <div class="space-y-4 p-3">
    <Notice v-if="allowed === false" kind="info">You can view this node's labels and taints but not change them.</Notice>

    <section>
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h2 class="panel-title flex items-center gap-2"><Fa :icon="faTag" class="text-fg-muted" /> Labels</h2>
        <label class="ml-3 flex items-center gap-1.5 text-fg-muted"><input v-model="showManaged" type="checkbox" class="accent-[var(--accent)]" /> Show {{ count(hiddenCount, 'automatic label') }}</label>
        <input v-model="filter" type="search" class="input ml-auto w-56" placeholder="Filter labels" aria-label="Filter labels" />
      </div>
      <ScrollArea label="Labels">
        <table class="table-dense">
          <thead>
            <tr><th>Key</th><th>Value</th><th class="w-24">Action</th></tr>
          </thead>
          <tbody>
            <tr v-for="l in labels" :key="l.key">
              <td class="mono">
                {{ l.key }}
                <Fa v-if="l.managed" :icon="faLock" class="ml-1 text-[10px] text-fg-subtle" title="Maintained automatically" />
              </td>
              <td class="mono text-fg-muted">{{ l.value }}</td>
              <td class="text-right">
                <button type="button" class="btn btn-sm btn-ghost text-bad" :disabled="allowed !== true" :aria-label="`Remove ${l.key}`" @click="removeLabel(l.key, l.managed)"><Fa :icon="faTrash" /></button>
              </td>
            </tr>
            <tr v-if="!labels.length"><td colspan="3" class="h-12 text-center text-fg-subtle">No labels to show</td></tr>
          </tbody>
          <tfoot>
            <tr>
              <td class="p-2"><input v-model="newKey" aria-label="Key of the new label" :aria-describedby="labelProblem ? 'label-problem' : undefined" class="input mono" placeholder="example.com/rack" :disabled="allowed !== true" @keydown.enter="addLabel" /></td>
              <td class="p-2"><input v-model="newValue" aria-label="Value of the new label" :aria-describedby="labelProblem ? 'label-problem' : undefined" class="input mono" placeholder="r12" :disabled="allowed !== true" @keydown.enter="addLabel" /></td>
              <td class="p-2 text-right"><button type="button" class="btn btn-sm" :disabled="allowed !== true || !labelValid" @click="addLabel"><Fa :icon="faPlus" /> Add</button></td>
            </tr>
          </tfoot>
        </table>
      </ScrollArea>
      <p v-if="labelProblem" id="label-problem" class="mt-1 text-xs text-bad">{{ labelProblem }}</p>
    </section>

    <section>
      <h2 class="panel-title mb-2 flex items-center gap-2"><Fa :icon="faBan" class="text-fg-muted" /> Taints</h2>
      <p class="mb-2 text-fg-muted">Taints repel workloads that do not tolerate them. <span class="mono">NoSchedule</span> keeps new VMs off; <span class="mono">NoExecute</span> also evicts running ones.</p>
      <ScrollArea label="Taints">
        <table class="table-dense">
          <thead>
            <tr><th>Key</th><th>Value</th><th>Effect</th><th class="w-24">Action</th></tr>
          </thead>
          <tbody>
            <tr v-for="t in taints" :key="`${t.key}:${t.effect}`">
              <td class="mono">{{ t.key }}</td>
              <td class="mono text-fg-muted">{{ t.value ?? '' }}</td>
              <td><span class="chip" :class="t.effect === 'NoExecute' ? 'bg-bad/15 text-bad' : t.effect === 'NoSchedule' ? 'bg-warn/15 text-warn' : ''">{{ t.effect }}</span></td>
              <td class="text-right">
                <button type="button" class="btn btn-sm btn-ghost text-bad" :disabled="allowed !== true" :aria-label="`Remove ${t.key}:${t.effect}`" @click="removeTaint(t)"><Fa :icon="faTrash" /></button>
              </td>
            </tr>
            <tr v-if="!taints.length"><td colspan="4" class="h-12 text-center text-fg-subtle">No taints</td></tr>
          </tbody>
          <tfoot>
            <tr>
              <td class="p-2"><input v-model="taintKey" aria-label="Key of the new taint" :aria-describedby="taintProblem ? 'taint-problem' : undefined" class="input mono" placeholder="dedicated" :disabled="allowed !== true" @keydown.enter="addTaint" /></td>
              <td class="p-2"><input v-model="taintValue" aria-label="Value of the new taint" :aria-describedby="taintProblem ? 'taint-problem' : undefined" class="input mono" placeholder="gpu (optional)" :disabled="allowed !== true" @keydown.enter="addTaint" /></td>
              <td class="p-2">
                <select v-model="taintEffect" aria-label="Effect of the new taint" class="input" :disabled="allowed !== true">
                  <option>NoSchedule</option>
                  <option>PreferNoSchedule</option>
                  <option>NoExecute</option>
                </select>
              </td>
              <td class="p-2 text-right"><button type="button" class="btn btn-sm" :disabled="allowed !== true || !taintValid" @click="addTaint"><Fa :icon="faPlus" /> Add</button></td>
            </tr>
          </tfoot>
        </table>
      </ScrollArea>
      <p v-if="taintEffect === 'NoExecute'" class="mt-1 text-xs text-warn">{{ affected }}</p>
      <p v-if="taintProblem" id="taint-problem" class="mt-1 text-xs text-bad">{{ taintProblem }}</p>
    </section>
  </div>
</template>
