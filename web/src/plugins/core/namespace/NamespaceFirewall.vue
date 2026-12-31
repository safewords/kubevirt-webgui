<script setup lang="ts">
import { computed } from 'vue'
import { faPlus, faTrash, faFileCode, faLock } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { useInventory } from '@/plugins/core/inventory'
import { useWatch } from '@/stores/watch'
import { can } from '@/stores/access'
import { confirm, openDialog, run } from '@/services/dialogs'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import FirewallRuleDialog from './FirewallRuleDialog.vue'
import PolicyYamlDialog from './PolicyYamlDialog.vue'
import { launcherLabels, peerText, portsText, selects, selectorText } from './selectors'

const props = defineProps<{ ctx: ObjectContext; vm?: string }>()
const inv = useInventory()
const namespace = computed(() => props.ctx.namespace ?? props.ctx.name)
const policies = useWatch(() => ({ apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: namespace.value }))

interface Row {
  key: string
  policy: KObject
  direction: 'IN' | 'OUT'
  target: string
  peers: string
  ports: string
}

const vms = computed(() => inv.vms.filter((v) => v.metadata.namespace === namespace.value))
/** The pod's own labels decide, so a policy that names several VMs, or a label of this one, counts. */
const applies = (policy: KObject, vm: KObject | null, name: string) => selects(policy.spec?.podSelector, launcherLabels(vm, name))
const mine = computed(() =>
  policies.items.value.filter((policy) => {
    const labels = policy.spec?.podSelector?.matchLabels ?? {}
    return !props.vm || !Object.keys(labels).length || labels['kubevirt.io'] === 'virt-launcher' || labels['vm.kubevirt.io/name'] === props.vm || labels['kubevirt.io/vm'] === props.vm
  }),
)

// Each rule of each policy as a row, the way a Proxmox firewall lists rules.
const rows = computed<Row[]>(() =>
  mine.value.flatMap((policy) => {
    const { podSelector, policyTypes, ingress, egress } = policy.spec!
    const target = selectorText(podSelector)
    const types: string[] = policyTypes ?? (egress ? ['Ingress', 'Egress'] : ['Ingress'])
    return types.flatMap((type): Row[] => {
      const [direction, rules, peersOf] = type === 'Ingress' ? (['IN', ingress ?? [], 'from'] as const) : (['OUT', egress ?? [], 'to'] as const)
      if (!rules.length) return [{ key: `${policy.metadata.uid}/${type}/deny`, policy, direction, target, peers: 'DROP all (no allow rules)', ports: '' }]
      return (rules as any[]).map((rule, i) => ({ key: `${policy.metadata.uid}/${type}/${i}`, policy, direction, target, peers: rule[peersOf]?.length ? rule[peersOf].map(peerText).join('; ') : 'any', ports: portsText(rule.ports) }))
    })
  }),
)

const columns: Column<Row>[] = [
  { key: 'direction', label: 'Direction', width: '90px' },
  { key: 'target', label: 'Applies to' },
  { key: 'peers', label: 'Source / destination' },
  { key: 'ports', label: 'Ports' },
  { key: 'policy', label: 'Policy', value: (r) => r.policy.metadata.name },
  { key: 'comment', label: 'Comment', value: (r) => r.policy.metadata.annotations?.['kubevirt-webgui/comment'] ?? '' },
  { key: 'actions', label: 'Actions', sortable: false, value: () => '' },
]

const canCreate = computed(() => can({ verb: 'create', group: 'networking.k8s.io', resource: 'networkpolicies', namespace: namespace.value }) === true)
const canDelete = computed(() => can({ verb: 'delete', group: 'networking.k8s.io', resource: 'networkpolicies', namespace: namespace.value }) === true)

const count = (n: number) => `${n} VM${n === 1 ? '' : 's'}`

async function remove(policy: KObject) {
  const affected = vms.value.filter((v) => applies(policy, v, v.metadata.name)).length
  const ok = await confirm({
    title: 'Delete firewall policy',
    message: `Delete the NetworkPolicy ${policy.metadata.name} with all of its rules? It applies to ${count(affected)} in ${namespace.value}.\n\nA VM that no other policy selects then accepts all traffic. One that another policy selects loses what only this policy allowed.`,
    confirmText: 'Delete policy',
    danger: true,
  })
  if (ok) await run('Delete firewall policy', () => k8s.delete({ apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: namespace.value, name: policy.metadata.name }))
}

async function isolate() {
  const target = props.vm ? `the VM ${props.vm}` : `every VM in ${namespace.value} (${count(vms.value.length)} now, and those created later)`
  const ok = await confirm({
    title: 'Drop incoming traffic',
    message: `Drop all traffic to ${target}, except what other rules allow? Connections from outside that no rule allows stop working. This creates a NetworkPolicy that you can delete again.`,
    confirmText: 'Drop incoming traffic',
    danger: true,
  })
  if (!ok) return
  const name = props.vm ? `fw-${props.vm}-default-drop-in`.slice(0, 63) : 'fw-vms-default-drop-in'
  await run('Drop incoming traffic', () =>
    k8s.create({ apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: namespace.value }, {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { name, namespace: namespace.value, labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui' }, annotations: { 'kubevirt-webgui/comment': 'default policy: DROP in' } },
      spec: { podSelector: { matchLabels: props.vm ? { 'vm.kubevirt.io/name': props.vm } : { 'kubevirt.io': 'virt-launcher' } }, policyTypes: ['Ingress'] },
    }),
  )
}
</script>

<template>
  <div class="space-y-3 p-3">
    <div class="flex flex-wrap items-center gap-2">
      <h2 class="panel-title mr-auto">Firewall rules <span class="font-normal text-fg-muted">(NetworkPolicies{{ vm ? ` that apply to ${vm}` : '' }})</span></h2>
      <button type="button" class="btn btn-sm" :disabled="!canCreate" @click="isolate"><Fa :icon="faLock" /> Default DROP in</button>
      <button type="button" class="btn btn-sm btn-primary" :disabled="!canCreate" @click="openDialog(FirewallRuleDialog, { namespace, vm })"><Fa :icon="faPlus" /> Add rule</button>
    </div>
    <LoadError v-if="policies.error.value" what="the firewall rules" :error="policies.error.value" @retry="policies.retry" />
    <DataTable v-else label="Firewall rules" :columns="columns" :rows="rows" :row-key="(r) => r.key" filterable :loading="!policies.synced.value" empty-text="No policies: all traffic is allowed (policy ACCEPT)">
      <template #cell-direction="{ value }">
        <span class="chip" :class="value === 'IN' ? 'bg-info/15 text-info' : 'bg-accent-soft text-accent'">{{ value }}</span>
      </template>
      <template #cell-peers="{ value }">
        <span class="block max-w-[360px] truncate" :class="String(value).startsWith('DROP') ? 'text-bad' : ''" :title="String(value)">{{ value }}</span>
      </template>
      <template #cell-comment="{ value }"><span class="block max-w-[280px] truncate text-fg-muted" :title="String(value)">{{ value }}</span></template>
      <template #cell-actions="{ row }">
        <span class="flex gap-1.5">
          <button type="button" class="btn btn-sm btn-ghost" title="View or edit YAML" :aria-label="`View or edit the YAML of ${row.policy.metadata.name}`" @click="openDialog(PolicyYamlDialog, { policy: row.policy })"><Fa :icon="faFileCode" /></button>
          <button type="button" class="btn btn-sm btn-ghost text-bad" :disabled="!canDelete" title="Delete policy" :aria-label="`Delete ${row.policy.metadata.name}`" @click="remove(row.policy)"><Fa :icon="faTrash" /></button>
        </span>
      </template>
    </DataTable>
    <p class="text-xs text-fg-muted">Enforcement depends on the cluster's CNI. VMs are matched by their launcher pods' labels (<span class="mono">vm.kubevirt.io/name</span>); with masquerade networking the guest's traffic is the pod's traffic.</p>
  </div>
</template>
