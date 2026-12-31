<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { faMicrochip, faMemory, faNetworkWired, faDisplay, faCircleInfo, faTerminal, faRotate } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { MetricSample } from '@/api/types'
import { errorMessage, gateway, type RpcError, type Subscription } from '@/api/gateway'
import { vmApi } from '@/api/k8s'
import Gauge from '@/components/ui/Gauge.vue'
import LoadError from '@/components/ui/LoadError.vue'
import TimeChart from '@/components/ui/TimeChart.vue'
import StateBadge from '@/components/ui/StateBadge.vue'
import Notice from '@/components/ui/Notice.vue'
import { addresses, condition, instancetypeName, isTrue, memoryBytes, osName, preferenceName, runStrategy, templateSpec, vcpus, vmState, tags, NOTES_ANNOTATION, schedulingHints, unschedulableReason } from '@/util/kubevirt'
import { useInventory } from '@/plugins/core/inventory'
import { age, bytes, cores, dateTime, quantity } from '@/util/format'
import { routeTo } from '@/util/nav'

const props = defineProps<{ ctx: ObjectContext }>()
const router = useRouter()

const vm = computed(() => props.ctx.object)
const vmi = computed(() => props.ctx.related.vmi)
const state = computed(() => vmState(vm.value, vmi.value))
const spec = computed(() => (vmi.value ? vmi.value.spec : templateSpec(vm.value)) ?? {})
const cpuCount = computed(() => vcpus(spec.value))
const memory = computed(() => memoryBytes(spec.value) || quantity(vmi.value?.status?.memory?.guestCurrent))
/** An instance type brings processors and memory with it: a VM that is off does not say how much. */
const sized = computed(() => !!spec.value.domain?.cpu || !!memory.value || !instancetypeName(vm.value))
const ips = computed(() => addresses(vmi.value))

const samples = ref<MetricSample[]>([])
const samplesError = ref<RpcError | null>(null)
let sub: Subscription | null = null

function subscribe() {
  sub?.close()
  samples.value = []
  samplesError.value = null
  if (!vmi.value) return
  sub = gateway.subscribe(
    'metrics.vmi',
    { namespace: props.ctx.namespace, name: props.ctx.name },
    (event) => {
      if (event.type === 'history') samples.value = event.samples
      else if (event.type === 'sample' && samples.value.at(-1)?.ts !== event.sample.ts) samples.value = [...samples.value.slice(-719), event.sample]
    },
    (error) => (samplesError.value = error ?? null),
  )
}
watch(() => vmi.value?.metadata.uid, subscribe, { immediate: true })
onBeforeUnmount(() => sub?.close())

const latest = computed(() => samples.value.at(-1))
const cpuSeries = computed(() => [{ label: 'CPU usage', color: 'var(--chart-1)', points: samples.value.map((s) => ({ ts: s.ts, value: s.cpu })) }])
const memSeries = computed(() => [{ label: 'Host memory (QEMU)', color: 'var(--chart-2)', points: samples.value.map((s) => ({ ts: s.ts, value: s.memory })) }])

const onScreen = computed(() => ['running', 'paused', 'migrating'].includes(state.value))
const screenshot = ref<string | null>(null)
const screenshotError = ref<string | null>(null)
async function refreshShot() {
  const uid = vmi.value?.metadata.uid
  const wanted = () => onScreen.value && vmi.value?.metadata.uid === uid
  if (!wanted()) return
  try {
    const { dataUrl } = await vmApi.screenshot(props.ctx.namespace!, props.ctx.name)
    // It may have stopped since.
    if (!wanted()) return
    screenshot.value = dataUrl
    screenshotError.value = null
  } catch (e) {
    screenshotError.value = errorMessage(e)
  }
}
watch(
  () => onScreen.value && vmi.value?.metadata.uid,
  () => {
    screenshot.value = screenshotError.value = null
    void refreshShot()
  },
  { immediate: true },
)
const shotTimer = setInterval(refreshShot, 15000)
onBeforeUnmount(() => clearInterval(shotTimer))

/** When the guest was started. The `Ready` condition changes with every pause. */
const startedAt = computed(() => vmi.value?.status?.phaseTransitionTimestamps?.find((t: any) => t.phase === 'Running')?.phaseTransitionTimestamp ?? condition(vmi.value, 'Ready')?.lastTransitionTime ?? vmi.value?.metadata.creationTimestamp)
const migratable = computed(() => condition(vmi.value, 'LiveMigratable'))
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const topology = computed(() => {
  const { sockets = 1, cores = 1, threads = 1, model } = spec.value.domain?.cpu ?? {}
  return [counted(sockets, 'socket'), counted(cores, 'core'), counted(threads, 'thread'), model].filter(Boolean).join(', ')
})

const notes = computed(() => vm.value?.metadata.annotations?.[NOTES_ANNOTATION] ?? '')
const agent = computed(() => condition(vmi.value, 'AgentConnected'))
const volumes = computed(() => spec.value.volumes ?? [])
const nics = computed(() => spec.value.domain?.devices?.interfaces ?? [])
const inv = useInventory()
const unschedulable = computed(() => unschedulableReason(vmi.value))
const hints = computed(() => (unschedulable.value ? schedulingHints(unschedulable.value, spec.value, inv.nodes) : []))
// The pending attempt was made from the VM as it was then; KubeVirt does not
// update it when the VM changes (it only sets RestartRequired). Say what
// differs, so a fix already made does not look like it did nothing.
const staleChanges = computed(() => {
  if (!vmi.value || !vm.value) return []
  const now = templateSpec(vm.value)
  const then = vmi.value.spec ?? {}
  const out: string[] = []
  const memNow = now?.domain?.memory?.guest ?? now?.domain?.resources?.requests?.memory
  const memThen = then?.domain?.memory?.guest ?? then?.domain?.resources?.requests?.memory
  if (memNow && memThen && quantity(memNow) !== quantity(memThen)) out.push(`memory ${memThen} → ${memNow}`)
  if (vcpus(now) !== vcpus(then)) out.push(`vCPUs ${vcpus(then)} → ${vcpus(now)}`)
  const place = (s: any) => JSON.stringify([s?.nodeSelector ?? null, s?.affinity?.nodeAffinity ?? null, s?.tolerations ?? null])
  if (place(now) !== place(then)) out.push('placement (node selector, affinity or tolerations)')
  if (!out.length && isTrue(vm.value, 'RestartRequired')) out.push('settings that need a restart')
  return out
})
</script>

<template>
  <div class="grid gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div class="card min-w-0">
      <h2 class="card-header"><Fa :icon="faCircleInfo" class="text-fg-muted" /> <span class="min-w-0 truncate">{{ ctx.name }}</span></h2>
      <div class="grid gap-4 p-3 sm:grid-cols-[1fr_220px]">
        <dl class="kv">
          <dt>Status</dt>
          <dd><StateBadge :state="state" :label="vm?.status?.printableStatus ?? vmi?.status?.phase" /></dd>
          <dt>Node</dt>
          <dd>
            <RouterLink v-if="vmi?.status?.nodeName" class="text-accent hover:underline" :to="routeTo({ kind: 'node', name: vmi.status.nodeName })">{{ vmi.status.nodeName }}</RouterLink>
            <span v-else class="text-fg-subtle">—</span>
          </dd>
          <dt>Uptime</dt>
          <dd>{{ onScreen ? age(startedAt) : '—' }}</dd>
          <dt>Operating system</dt>
          <dd>{{ osName(vm, vmi) ?? '—' }}</dd>
          <dt>Guest agent</dt>
          <dd :class="agent?.status === 'True' ? 'text-ok' : 'text-fg-subtle'">{{ agent?.status === 'True' ? 'connected' : vmi ? 'not connected' : '—' }}</dd>
          <dt>IP addresses</dt>
          <dd>
            <span v-if="!ips.length" class="text-fg-subtle">—</span>
            <span v-for="ip in ips" :key="ip" class="mono mr-2">{{ ip }}</span>
          </dd>
          <dt>Run strategy</dt>
          <dd>{{ runStrategy(vm) }}</dd>
          <dt>Instance type</dt>
          <dd>{{ instancetypeName(vm) ?? 'custom' }}{{ preferenceName(vm) ? ` · preference ${preferenceName(vm)}` : '' }}</dd>
          <dt>Live migratable</dt>
          <dd>
            <span v-if="!vmi" class="text-fg-subtle">—</span>
            <span v-else-if="!migratable" class="text-fg-muted">not known yet</span>
            <span v-else-if="migratable.status === 'True'" class="text-ok">yes</span>
            <template v-else>
              <span class="text-warn">no{{ migratable.reason ? ` (${migratable.reason})` : '' }}</span>
              <span v-if="migratable.message" class="block text-xs text-fg-muted">{{ migratable.message }}</span>
            </template>
          </dd>
          <dt>Created</dt>
          <dd>{{ dateTime(vm?.metadata.creationTimestamp ?? vmi?.metadata.creationTimestamp) }}</dd>
          <dt>Tags</dt>
          <dd>
            <span v-if="!tags(vm).length" class="text-fg-subtle">none</span>
            <span v-for="t in tags(vm)" :key="t" class="chip mr-1 bg-accent-soft text-accent">{{ t }}</span>
          </dd>
        </dl>
        <div class="flex flex-col gap-2">
          <button
            type="button"
            class="group relative aspect-[4/3] overflow-hidden rounded-md border border-line bg-[#121417]"
            :disabled="!screenshot"
            title="Open the console"
            @click="router.push(routeTo({ kind: 'vm', name: ctx.name, namespace: ctx.namespace }, 'console'))"
          >
            <img v-if="screenshot" :src="screenshot" class="size-full object-contain" alt="Console screenshot" />
            <div v-else class="flex size-full flex-col items-center justify-center gap-1 text-fg-subtle">
              <Fa :icon="faDisplay" class="text-2xl" />
              <span class="text-xs">{{ !onScreen ? 'Not running' : screenshotError ? 'No picture of its screen' : 'No display' }}</span>
              <span v-if="screenshotError" class="line-clamp-3 px-2 text-[11px] break-words">{{ screenshotError }}</span>
            </div>
            <span v-if="screenshot" class="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-xs text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"><Fa :icon="faTerminal" /> Open console</span>
          </button>
          <button v-if="screenshot || screenshotError" type="button" class="btn btn-sm btn-ghost self-end" @click="refreshShot"><Fa :icon="faRotate" /> Refresh</button>
        </div>
      </div>
    </div>

    <div class="card min-w-0">
      <h2 class="card-header"><Fa :icon="faMicrochip" class="text-fg-muted" /> Resources</h2>
      <div class="space-y-4 p-3">
        <Gauge
          label="CPU usage"
          :value="latest ? latest.cpu / cpuCount : null"
          :detail="latest ? `${cores(latest.cpu)} of ${cpuCount} vCPU` : sized ? `${cpuCount} vCPU` : 'set by its instance type'"
        />
        <Gauge
          label="Memory (host, incl. overhead)"
          :value="latest && memory ? latest.memory / memory : null"
          :detail="latest ? `${bytes(latest.memory)} of ${bytes(memory)}` : sized ? bytes(memory) : 'set by its instance type'"
        />
        <dl class="kv">
          <dt><Fa :icon="faMicrochip" class="mr-1" /> Processors</dt>
          <dd>
            <template v-if="sized">{{ cpuCount }} vCPU <span class="text-fg-muted">({{ topology }})</span></template>
            <template v-else>set by its instance type</template>
          </dd>
          <dt><Fa :icon="faMemory" class="mr-1" /> Memory</dt>
          <dd>{{ sized ? bytes(memory) : 'set by its instance type' }}</dd>
          <dt>Disks</dt>
          <dd>{{ volumes.length }}</dd>
          <dt><Fa :icon="faNetworkWired" class="mr-1" /> Network</dt>
          <dd>{{ counted(nics.length, 'interface') }}</dd>
        </dl>
      </div>
    </div>

    <LoadError v-if="samplesError" class="xl:col-span-2" what="the usage figures" :error="samplesError" @retry="subscribe" />
    <TimeChart title="CPU usage" :series="cpuSeries" :format="(v) => cores(v)" :max="cpuCount" />
    <TimeChart title="Memory usage" :series="memSeries" :format="(v) => bytes(v, 0)" :max="memory * 1.15" />

    <div v-if="notes" class="card min-w-0 xl:col-span-2">
      <h2 class="card-header">Notes</h2>
      <div class="p-3 break-words whitespace-pre-wrap">{{ notes }}</div>
    </div>
    <Notice v-if="unschedulable" kind="error" class="xl:col-span-2">
      <p class="font-medium">This VM was started but cannot be placed on any node, so it is not running.</p>
      <p v-if="staleChanges.length" class="mt-1.5">
        This attempt was made before your changes ({{ staleChanges.join(', ') }}) and keeps the old settings; the reasons below are about it.
        <strong>Press Start</strong> to discard it and try again with the current settings.
      </p>
      <ul v-if="hints.length" class="mt-1.5 list-disc space-y-1 pl-5">
        <li v-for="(h, i) in hints" :key="i">{{ h.problem }} <span class="text-fg-muted">Remedy: {{ h.remedy }}</span></li>
      </ul>
      <p class="mt-1.5 text-xs text-fg-muted">
        KubeVirt treats this attempt as “already running” and does not pick up changed settings by itself. After fixing the cause (less memory, a wider placement), press Start: it discards this attempt and starts again with the current settings. Stop cancels it instead.
        Scheduler: <span class="mono">{{ unschedulable }}</span>
      </p>
    </Notice>
    <Notice v-if="vm?.status?.stateChangeRequests?.length" kind="info" class="xl:col-span-2">A state change is pending: {{ vm.status.stateChangeRequests.map((r: any) => r.action).join(', ') }}</Notice>
  </div>
</template>
