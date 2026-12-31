<script setup lang="ts">
/**
 * Network → Off-subnet client NAT: per bridged interface, which client
 * ranges the node agent rewrites to a LAN address so a guest that trusts only
 * its own subnet answers them, and what the agent reports it did.
 */
import { computed, reactive, ref, useId, watch } from 'vue'
import { faFloppyDisk, faRotate, faTrash, faVial } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Notice from '@/components/ui/Notice.vue'
import { errorMessage } from '@/api/gateway'
import { k8s } from '@/api/k8s'
import { can } from '@/stores/access'
import { ask, confirm, run, toast } from '@/services/dialogs'
import { age } from '@/util/format'
import { templateSpec } from '@/util/kubevirt'
import { updateVm } from '@/plugins/core/vm/update'
import {
  SPEC_ANNOTATION, isIpv4, loadPresets, problems, readEntries, readStatus, savePresets, splitRanges, writeEntries,
  type NatEntry, type RangePreset,
} from './offsubnet'

const props = defineProps<{ ctx: ObjectContext }>()
const id = useId()

const vmi = computed(() => props.ctx.related.vmi)
const mayEdit = computed(() => can({ verb: 'patch', group: 'kubevirt.io', resource: 'virtualmachines', namespace: props.ctx.namespace, name: props.ctx.name }) === true)

/** Bridged interfaces on a Multus network: the only ones this applies to. */
const bridged = computed(() => {
  const spec = templateSpec(props.ctx.object ?? vmi.value)
  const networks: any[] = spec.networks ?? []
  return ((spec.domain?.devices?.interfaces ?? []) as any[])
    .filter((i) => i.bridge !== undefined && networks.find((n) => n.name === i.name)?.multus)
    .map((i) => i.name as string)
})

/** The guest's IPv4 address on an interface, from the guest agent. */
function detectedIp(name: string): string | undefined {
  const live = (vmi.value?.status?.interfaces ?? []).find((s: any) => s.name === name)
  return [live?.ipAddress, ...(live?.ipAddresses ?? [])].find((a) => a && isIpv4(a))
}

interface Row {
  interface: string
  on: boolean
  enabled: boolean
  ranges: string
  guestIP: string
  snatTo: string
  gatewayMAC: string
}

const saved = computed(() => readEntries(props.ctx.object))
const rows = reactive<Row[]>([])
const dirty = ref(false)
const written = (value: string | undefined) => (value && value !== 'auto' ? value : '')

function reset() {
  rows.splice(0, rows.length, ...bridged.value.map((name) => {
    const e = saved.value.find((s) => s.interface === name)
    return {
      interface: name,
      on: !!e,
      enabled: e?.enabled !== false,
      ranges: (e?.clients ?? []).join(', '),
      guestIP: written(e?.guestIP),
      snatTo: e?.snatTo ?? '',
      gatewayMAC: written(e?.gatewayMAC),
    }
  }))
  dirty.value = false
}
// Follow the VM until the user starts editing.
watch([saved, bridged], () => { if (!dirty.value) reset() }, { immediate: true })

const entries = computed<NatEntry[]>(() =>
  rows.filter((r) => r.on).map((r) => ({
    interface: r.interface,
    clients: splitRanges(r.ranges),
    guestIP: r.guestIP.trim() || 'auto',
    snatTo: r.snatTo.trim(),
    gatewayMAC: r.gatewayMAC.trim().toLowerCase() || 'auto',
    enabled: r.enabled,
  })),
)
const errors = computed(() => entries.value.flatMap((e) => problems(e).map((p) => `${e.interface}: ${p}`)))
const unmanagedInterfaces = computed(() => saved.value.filter((e) => !bridged.value.includes(e.interface)).map((e) => e.interface))

// --- presets ------------------------------------------------------------------------------

const presets = ref<RangePreset[]>(loadPresets())
function usePreset(row: Row, select: HTMLSelectElement) {
  const preset = presets.value.find((p) => p.name === select.value)!
  row.ranges = preset.clients.join(', ')
  dirty.value = true
  select.value = ''
}
async function savePreset(row: Row) {
  const clients = splitRanges(row.ranges)
  const name = (await ask({ title: 'Save client ranges', label: 'Name', hint: `${clients.join(', ')}. The preset is kept in this browser; a name that is taken is replaced.`, confirmText: 'Save preset', value: 'VPN' }))?.trim()
  if (!name) return
  presets.value = [...presets.value.filter((p) => p.name !== name), { name, clients }]
  savePresets(presets.value)
  toast('success', 'Preset saved', `${name}: ${clients.join(', ')}`)
}

// --- saving -------------------------------------------------------------------------------

const busy = ref(false)
async function save() {
  const text = writeEntries(entries.value)
  busy.value = true
  const ok = await run(text ? 'Set off-subnet client NAT' : 'Remove off-subnet client NAT', async () => {
    // The template, so every future VMI carries it…
    await updateVm(props.ctx, () => ({ spec: { template: { metadata: { annotations: { [SPEC_ANNOTATION]: text } } } } }))
    // …and the running one, so it applies now rather than at the next start.
    if (vmi.value) {
      await k8s.patch(
        { apiVersion: 'kubevirt.io/v1', resource: 'virtualmachineinstances', namespace: props.ctx.namespace, name: props.ctx.name },
        { metadata: { annotations: { [SPEC_ANNOTATION]: text } } },
      )
    }
    return true
  }, { quiet: true })
  busy.value = false
  if (ok) {
    dirty.value = false
    toast('success', text ? 'Off-subnet client NAT saved' : 'Off-subnet client NAT removed', vmi.value ? 'The node agent applies it within a few seconds.' : 'It applies when the VM starts.')
  }
}
async function removeAll() {
  const clients = saved.value.flatMap((e) => e.clients).join(', ')
  const ok = await confirm({ title: 'Remove off-subnet client NAT', message: `Remove the setting from ${props.ctx.name}? Clients in ${clients} then reach the guest from their own addresses again, and a guest that only trusts its LAN stops answering them.`, confirmText: 'Remove', danger: true })
  if (ok) await save()
}

// --- status -------------------------------------------------------------------------------

const status = computed(() => readStatus(vmi.value))
const reports = computed(() => Object.fromEntries((status.value?.interfaces ?? []).map((i) => [i.interface, i])))
const waitingForAgent = computed(() => !!vmi.value?.metadata.annotations?.[SPEC_ANNOTATION] && !status.value)
const COLOURS: Record<string, string> = { Applied: 'text-ok', Failed: 'text-bad', Pending: 'text-warn' }
const stateClass = (state: string) => COLOURS[state] ?? 'text-fg-subtle'

/**
 * Test: there is no way to send traffic *from* a client range inside the
 * cluster — replies go to the gateway, not back — so this re-reads the
 * agent's counters and says whether connections from the ranges arrived
 * since the last look.
 */
const lastCount: Record<string, number> = {}
const testResult = ref<Record<string, string>>({})
async function look(name: string): Promise<string> {
  const fresh = await k8s.get({ apiVersion: 'kubevirt.io/v1', resource: 'virtualmachineinstances', namespace: props.ctx.namespace!, name: props.ctx.name })
  const row = readStatus(fresh)?.interfaces.find((i) => i.interface === name)
  if (!row) return 'No report from the node agent yet.'
  if (row.state !== 'Applied') return `Not applied: ${row.message || row.state}.`
  const now = row.packets ?? 0
  const before = lastCount[name]
  lastCount[name] = now
  if (before === undefined) return `Applied on ${row.bridge}; ${now} connection(s) translated so far. Connect from a client in ${(row.clients ?? []).join(', ')}, then Test again.`
  return now > before ? `Working: ${now - before} new connection(s) from the client ranges were translated.` : 'No new connections from the client ranges since the last test (counters refresh about once a minute).'
}
async function test(name: string) {
  testResult.value[name] = await look(name).catch((e) => `Could not ask: ${errorMessage(e)}`)
}
</script>

<template>
  <div class="card">
    <div class="card-header h-auto min-h-9 flex-wrap justify-between py-1.5">
      <h2>Off-subnet client NAT <span class="font-normal text-fg-muted">(lets clients from other subnets, such as a VPN, reach a guest that only trusts its LAN)</span></h2>
      <span v-if="status" class="text-xs" :class="stateClass(status.state)">{{ status.state }}<span v-if="status.updated" class="text-fg-subtle"> · {{ age(status.updated) }} ago on {{ status.node }}</span></span>
    </div>
    <div class="space-y-3 p-3">
      <p class="text-fg-muted">
        Inside this VM's launcher pod, traffic from the client ranges to the guest is rewritten to come from <em>Translate to</em>, usually the LAN gateway, so the guest answers it; replies are kept on the bridge. The node agent re-applies it on every start and migration. The guest then sees every such client as that one address.
      </p>
      <div v-for="(row, i) in rows" :key="row.interface" class="rounded-md border border-line p-3">
        <div class="flex flex-wrap items-center gap-3">
          <label :id="`${id}-${i}`" class="flex items-center gap-2 font-medium"><input v-model="row.on" type="checkbox" class="accent-[var(--accent)]" :disabled="!mayEdit" @change="dirty = true" /> {{ row.interface }}</label>
          <label v-if="row.on" class="flex items-center gap-2 text-fg-muted"><input v-model="row.enabled" type="checkbox" class="accent-[var(--accent)]" :aria-describedby="`${id}-${i}`" :disabled="!mayEdit" @change="dirty = true" /> enabled</label>
          <span v-if="reports[row.interface]" class="text-xs" :class="stateClass(reports[row.interface].state)">
            {{ reports[row.interface].state }}{{ reports[row.interface].message ? `: ${reports[row.interface].message}` : '' }}
          </span>
        </div>
        <!-- Each label is followed by its field; the interface it belongs to is said with it. -->
        <div v-if="row.on" class="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[140px_minmax(0,1fr)]">
          <label :for="`${id}-${i}-ranges`" class="pt-1.5 text-fg-muted">Client ranges</label>
          <div class="flex flex-wrap gap-2">
            <input :id="`${id}-${i}-ranges`" v-model="row.ranges" :aria-describedby="`${id}-${i}`" class="input mono min-w-40 flex-1" placeholder="10.1.0.0/24, 10.2.0.0/24" spellcheck="false" :disabled="!mayEdit" @input="dirty = true" />
            <select v-if="presets.length" aria-label="Use a preset" :aria-describedby="`${id}-${i}`" class="input w-32" :disabled="!mayEdit" @change="usePreset(row, $event.target as HTMLSelectElement)">
              <option value="">Presets…</option>
              <option v-for="p in presets" :key="p.name" :value="p.name">{{ p.name }}</option>
            </select>
            <button type="button" class="btn" :disabled="!splitRanges(row.ranges).length" title="Save these ranges as a preset in this browser" @click="savePreset(row)">Save preset</button>
          </div>
          <label :for="`${id}-${i}-guest`" class="pt-1.5 text-fg-muted">Guest address</label>
          <input :id="`${id}-${i}-guest`" v-model="row.guestIP" :aria-describedby="`${id}-${i}`" class="input mono" :placeholder="detectedIp(row.interface) ? `auto (${detectedIp(row.interface)}, from the guest agent)` : 'auto (from the guest agent)'" spellcheck="false" :disabled="!mayEdit" @input="dirty = true" />
          <label :for="`${id}-${i}-snat`" class="pt-1.5 text-fg-muted">Translate to</label>
          <input :id="`${id}-${i}-snat`" v-model="row.snatTo" :aria-describedby="`${id}-${i}`" class="input mono" placeholder="the LAN gateway, e.g. 10.0.0.1" spellcheck="false" :disabled="!mayEdit" @input="dirty = true" />
          <label :for="`${id}-${i}-mac`" class="pt-1.5 text-fg-muted">Gateway MAC</label>
          <input :id="`${id}-${i}-mac`" v-model="row.gatewayMAC" :aria-describedby="`${id}-${i}`" class="input mono" :placeholder="reports[row.interface]?.gatewayMAC ? `auto (${reports[row.interface].gatewayMAC}, from the node's ARP table)` : 'auto (from the node\'s ARP table)'" spellcheck="false" :disabled="!mayEdit" @input="dirty = true" />
        </div>
        <div v-if="row.on && reports[row.interface]?.state === 'Applied'" class="mt-3 flex flex-wrap items-center gap-3 text-xs text-fg-muted">
          <span>bridge <span class="mono">{{ reports[row.interface].bridge }}</span></span>
          <span>{{ reports[row.interface].packets ?? 0 }} connection(s) translated</span>
          <button type="button" class="btn btn-sm" :aria-describedby="`${id}-${i}`" @click="test(row.interface)"><Fa :icon="faVial" /> Test</button>
          <span role="status">{{ testResult[row.interface] }}</span>
        </div>
      </div>
      <Notice v-if="errors.length" kind="warning"><div v-for="e in errors" :key="e">{{ e }}</div></Notice>
      <Notice v-if="unmanagedInterfaces.length" kind="warning">The setting names {{ unmanagedInterfaces.join(', ') }}, which this VM has no bridged Multus interface for; saving drops it.</Notice>
      <Notice v-if="waitingForAgent" kind="info">Waiting for the node agent. If nothing appears within a minute, it may not be installed: see <span class="mono">netagent</span> in the chart, or <span class="mono">deploy/netagent.yaml</span>.</Notice>
      <div v-if="mayEdit" class="flex justify-end gap-2">
        <button type="button" class="btn" :disabled="!dirty || busy" @click="reset"><Fa :icon="faRotate" /> Revert</button>
        <button v-if="saved.length && !entries.length" type="button" class="btn btn-danger" :disabled="busy" @click="removeAll"><Fa :icon="faTrash" /> Remove</button>
        <button v-else type="button" class="btn btn-primary" :disabled="!dirty || busy || !!errors.length" @click="save"><Fa :icon="faFloppyDisk" /> Save</button>
      </div>
    </div>
  </div>
</template>
