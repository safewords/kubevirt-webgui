<script setup lang="ts">
/** One OSD: its disk and how healthy it is, where its data sits, and what can be done to it. */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { faHardDrive, faArrowRightFromBracket, faArrowRightToBracket, faArrowDown, faMagnifyingGlass, faScaleBalanced, faFlag } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import TimeChart from '@/components/ui/TimeChart.vue'
import { errorMessage, gateway, isRpcError } from '@/api/gateway'
import { confirm, run } from '@/services/dialogs'
import { bytes } from '@/util/format'
import { ceph, count, fillOf, fillText, historyWindowMs, isSlow, latencyPoints, ms, ops, rate, refreshSoon, useCephPolling } from './useCeph'

const props = defineProps<{ id: number }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

// The figures stay live here even if the panel below goes away.
onBeforeUnmount(useCephPolling())

const osd = computed(() => ceph.osds?.osds?.find((o) => o.id === props.id))
const prom = computed(() => ceph.status?.osds?.find((o) => Number(o.id) === props.id))
const manage = computed(() => !!ceph.osds?.manage)
const fill = computed(() => fillOf(osd.value?.usedBytes, osd.value?.totalBytes))
const slow = computed(() => !!prom.value && isSlow(prom.value))
const msOf = (v: number | null | undefined) => (v == null ? '—' : ms(v))

const detail = ref<any>(null)
const detailError = ref<string | null>(null)
const noDashboard = ref(false)
async function loadDetail() {
  detailError.value = null
  try {
    detail.value = await gateway.call('ceph.osd.detail', { id: props.id })
  } catch (e) {
    if (isRpcError(e) && e.status === 501) noDashboard.value = true
    else detailError.value = errorMessage(e)
  }
}
void loadDetail()
const smart = computed(() => Object.entries((detail.value?.smart ?? {}) as Record<string, any>))
const md = computed(() => detail.value?.metadata ?? {})

/** What kind of disk: SMART gives a speed, or else Ceph says whether it turns. */
function typeOf(disk: any) {
  if (disk.rotationRate) return `HDD, ${disk.rotationRate} rpm`
  if (disk.rotationRate === 0 || md.value.rotational === '0') return 'SSD'
  return md.value.rotational === '1' ? 'HDD' : '—'
}

const latencySeries = computed(() => [{ label: `osd.${props.id} commit latency`, color: 'var(--chart-2)', points: latencyPoints(ceph.status?.history, props.id) }])

async function act(action: string, title: string, message: string, extra: Record<string, unknown> = {}, danger = false) {
  const ok = await confirm({ title, message, confirmText: title, danger })
  if (!ok) return
  await run(title, () => gateway.call('ceph.osd.action', { id: props.id, action, ...extra }), { openLog: true })
  refreshSoon()
}

function markOut() {
  const moving = osd.value?.usedBytes ? bytes(osd.value.usedBytes) : 'its data'
  const missing = ceph.status?.objects?.degraded
  const risk = missing ? `\n\n${count(missing)} data copies are already missing in this cluster. Moving more now adds load and leaves less room for another failure; if you can, let Ceph recover first.` : ''
  act('out', `Mark osd.${props.id} out`, `Ceph stops placing data on osd.${props.id} and copies what it holds (${moving}) to other OSDs. Use this when the disk or its machine will not come back soon. Copying takes a while and adds load; the OSD can be marked in again later.${risk}`, {}, true)
}
function markIn() {
  act('in', `Mark osd.${props.id} in`, `Ceph places data on osd.${props.id} again and moves a share back onto it.`)
}
function markDown() {
  act('down', `Mark osd.${props.id} down`, `Tells the cluster that osd.${props.id} is down. A running OSD notices and marks itself up again within seconds. This is for nudging a stuck one, not for stopping it.`)
}
function scrub(deep: boolean) {
  act(deep ? 'deep-scrub' : 'scrub', `${deep ? 'Deep-scrub' : 'Scrub'} osd.${props.id}`, deep ? `Reads and checksums every object on osd.${props.id} against its copies. Thorough, and heavy on the disk for a while.` : `Compares the object metadata on osd.${props.id} with the copies on other OSDs. Light.`)
}

/** Empty while the field is being typed in. */
const weight = ref<number | ''>(1)
const weightError = ref<string>()
watch(() => osd.value?.reweight, (now) => (weight.value = now ?? 1), { immediate: true })
function reweight() {
  const to = weight.value
  // An empty field must never count as 0: that would move everything away.
  weightError.value = to === '' || to < 0 || to > 1 ? 'Enter a number from 0 to 1.' : undefined
  if (weightError.value || to === '') return
  const from = osd.value!.reweight ?? 1
  const held = osd.value!.usedBytes
  const message =
    to === 0
      ? `With a weight of 0 osd.${props.id} holds nothing: everything on it (${bytes(held)}) moves to other OSDs, as when it is marked out.`
      : to < from
        ? `About ${bytes(held * (1 - to / from))} of the ${bytes(held)} on osd.${props.id} moves to other OSDs. A lower weight relieves an over-full or slow disk without taking it out.`
        : `Ceph moves data back onto osd.${props.id}, until it holds ${to === 1 ? 'its full share' : `${Math.round(to * 100)}% of its full share`}.`
  act('reweight', `Reweight osd.${props.id} from ${from} to ${to}`, message, { weight: to }, to === 0)
}
async function toggleNoout() {
  const enable = !osd.value?.flags?.includes('noout')
  const ok = await confirm({
    title: `${enable ? 'Set' : 'Clear'} noout on osd.${props.id}`,
    message: enable ? `If osd.${props.id} goes down, Ceph keeps it “in” and does not copy its data elsewhere. For maintenance on this one disk.` : `Ceph reacts normally if osd.${props.id} goes down.`,
    confirmText: enable ? 'Set noout' : 'Clear noout',
  })
  if (!ok) return
  await run(`noout on osd.${props.id}`, () => gateway.call('ceph.flag', { flag: 'noout', enabled: enable, osds: [props.id] }))
  refreshSoon()
}
</script>

<template>
  <Modal :title="`osd.${id}${osd?.host ? ` on ${osd.host}` : ''}`" :icon="faHardDrive" width="760px" @close="emit('close')">
    <div class="space-y-4">
      <Notice v-if="ceph.osds && !osd" kind="warning">Ceph no longer lists osd.{{ id }}, or the dashboard gives no answer. What is shown here may be out of date.</Notice>
      <!-- State -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div class="card p-2.5">
          <h3 class="text-xs font-normal text-fg-muted">State</h3>
          <div class="font-semibold" :class="!osd ? '' : osd.up && osd.in ? 'text-ok' : osd.up ? 'text-warn' : 'text-bad'">{{ osd ? `${osd.up ? 'up' : 'down'} · ${osd.in ? 'in' : 'out'}` : '—' }}</div>
          <div v-if="osd && !osd.flags" class="text-xs text-warn">flags not known</div>
          <div v-else-if="osd?.flags?.length" class="text-xs text-warn">{{ osd.flags.join(', ') }}</div>
        </div>
        <div class="card p-2.5">
          <h3 class="text-xs font-normal text-fg-muted">Fill</h3>
          <div class="font-semibold">{{ fillText(fill) }}</div>
          <div v-if="osd" class="text-xs text-fg-muted">{{ bytes(osd.usedBytes) }} of {{ bytes(osd.totalBytes) }}</div>
        </div>
        <div class="card p-2.5">
          <h3 class="text-xs font-normal text-fg-muted">Commit latency</h3>
          <div class="font-semibold" :class="slow ? 'text-warn' : ''">{{ msOf(prom?.commitLatencyMs) }}</div>
          <div class="text-xs text-fg-muted">apply {{ msOf(prom?.applyLatencyMs) }}</div>
        </div>
        <div class="card p-2.5">
          <h3 class="text-xs font-normal text-fg-muted">I/O now</h3>
          <div class="font-semibold">{{ osd ? `${ops(osd.readOps + osd.writeOps)} op/s` : '—' }}</div>
          <div v-if="osd" class="text-xs text-fg-muted">read {{ rate(osd.readBytes) }} · write {{ rate(osd.writeBytes) }}</div>
        </div>
      </div>

      <Notice v-if="slow" kind="warning">
        This disk takes {{ msOf(prom?.commitLatencyMs) }} to commit a write. A healthy one takes a few. It holds {{ osd?.pgs ?? '?' }} placement groups.
        A disk that is simply too slow for its share can be <strong>reweighted</strong> down to carry less; a failing one (see SMART below) should be replaced.
      </Notice>

      <TimeChart v-if="latencySeries[0].points.length > 1" title="Commit latency" :series="latencySeries" :format="ms" :window-ms="historyWindowMs(ceph.status?.history)" :height="110" />

      <!-- Disk -->
      <section>
        <h3 class="mb-1.5 font-medium">Disk</h3>
        <LoadError v-if="detailError" what="the details of this disk" :error="detailError" @retry="loadDetail" />
        <Notice v-else-if="noDashboard" kind="info">The disk's details come from the Ceph dashboard, which is not connected.</Notice>
        <Notice v-else-if="!detail" kind="loading">Loading…</Notice>
        <template v-else>
          <div v-for="[dev, d] in smart" :key="dev" class="card mb-2 p-3">
            <div class="flex flex-wrap items-baseline gap-x-3">
              <span class="font-medium break-all">{{ d.model ?? dev }}</span>
              <span class="mono text-xs text-fg-muted">serial {{ d.serial ?? '—' }} · firmware {{ d.firmware ?? '—' }}</span>
              <span class="ml-auto font-medium" :class="d.passed === false ? 'text-bad' : d.passed ? 'text-ok' : 'text-fg-muted'">SMART {{ d.passed === false ? 'FAILED' : d.passed ? 'passed' : 'unknown' }}</span>
            </div>
            <dl class="kv mt-2 grid-cols-2 sm:grid-cols-4">
              <dt>Type</dt><dd>{{ typeOf(d) }}</dd>
              <dt>Temperature</dt><dd :class="d.temperatureC > 60 ? 'text-warn' : ''">{{ d.temperatureC != null ? `${d.temperatureC} °C` : '—' }}</dd>
              <dt>Powered on</dt><dd>{{ d.powerOnHours != null ? `${d.powerOnHours.toLocaleString()} h (${(d.powerOnHours / 8766).toFixed(1)} y)` : '—' }}</dd>
              <dt>Wear</dt><dd :class="d.percentageUsed > 80 ? 'text-warn' : ''">{{ d.percentageUsed != null ? `${d.percentageUsed}% used` : '—' }}</dd>
              <dt>Reallocated</dt><dd :class="d.reallocatedSectors > 0 ? 'text-warn' : ''">{{ d.reallocatedSectors ?? '—' }}</dd>
              <dt>Pending</dt><dd :class="d.pendingSectors > 0 ? 'text-bad' : ''">{{ d.pendingSectors ?? '—' }}</dd>
              <dt>Uncorrectable</dt><dd :class="d.uncorrectable > 0 ? 'text-bad' : ''">{{ d.uncorrectable ?? '—' }}</dd>
              <dt>Media errors</dt><dd :class="d.mediaErrors > 0 ? 'text-bad' : ''">{{ d.mediaErrors ?? '—' }}</dd>
            </dl>
            <p v-if="d.error" class="mt-1 text-xs text-warn">{{ d.error }}</p>
          </div>
          <p v-if="!smart.length" class="mb-2 text-fg-muted">No SMART data. Ceph's devicehealth module has not read this disk yet.</p>
          <dl class="kv grid-cols-2 sm:grid-cols-4">
            <dt>Device</dt><dd class="mono">{{ md.devices ?? '—' }}</dd>
            <dt>Class</dt><dd>{{ md.deviceClass ?? osd?.deviceClass ?? '—' }}</dd>
            <dt>Store</dt><dd>{{ md.objectstore ?? '—' }}{{ md.dbDevice ? `, DB on ${md.dbDevice}` : '' }}</dd>
            <dt>Ceph</dt><dd>{{ md.version ?? '—' }}</dd>
            <dt>Kernel</dt><dd class="text-xs">{{ md.kernel ?? '—' }}</dd>
            <dt>OS</dt><dd class="text-xs">{{ md.distro ?? '—' }}</dd>
            <dt>Host memory</dt><dd>{{ bytes(md.memoryBytes) }}</dd>
          </dl>
        </template>
      </section>

      <template v-if="osd">
        <!-- Placement -->
        <section>
          <h3 class="mb-1.5 font-medium">Placement</h3>
          <dl class="kv grid-cols-2 sm:grid-cols-4">
            <dt>Placement groups</dt><dd>{{ osd.pgs ?? '—' }}</dd>
            <dt>CRUSH weight</dt><dd>{{ osd.crushWeight == null ? '—' : `${osd.crushWeight.toFixed(3)} TiB` }}</dd>
            <dt>Reweight</dt><dd :class="(osd.reweight ?? 1) < 1 ? 'text-warn' : ''">{{ osd.reweight ?? '—' }}</dd>
            <dt>Primary affinity</dt><dd>{{ osd.primaryAffinity ?? '—' }}</dd>
          </dl>
        </section>

        <!-- Actions -->
        <section>
          <h3 class="mb-1.5 font-medium">Actions</h3>
          <p v-if="!manage" class="text-fg-muted">Managing OSDs needs permission to update nodes in Kubernetes.</p>
          <div v-else class="space-y-3">
            <div class="flex flex-wrap gap-2">
              <button v-if="osd.in" type="button" class="btn btn-danger" @click="markOut"><Fa :icon="faArrowRightFromBracket" /> Mark out</button>
              <button v-else type="button" class="btn" @click="markIn"><Fa :icon="faArrowRightToBracket" /> Mark in</button>
              <button type="button" class="btn" :disabled="!osd.up" @click="markDown"><Fa :icon="faArrowDown" /> Mark down</button>
              <button type="button" class="btn" :disabled="!osd.up" @click="scrub(false)"><Fa :icon="faMagnifyingGlass" /> Scrub</button>
              <button type="button" class="btn" :disabled="!osd.up" @click="scrub(true)"><Fa :icon="faMagnifyingGlass" /> Deep scrub</button>
              <button type="button" class="btn" :disabled="!osd.flags" :title="osd.flags ? undefined : 'Ceph did not say which flags are set'" @click="toggleNoout"><Fa :icon="faFlag" /> {{ osd.flags?.includes('noout') ? 'Clear noout' : 'Set noout' }}</button>
            </div>
            <form class="flex flex-wrap items-center gap-2" novalidate @submit.prevent="reweight">
              <Field v-slot="field" label="Reweight" hint="From 0 (hold nothing) to 1 (its full share)." :error="weightError" class="max-w-52">
                <input v-bind="field" v-model.number="weight" type="number" min="0" max="1" step="0.05" class="input w-full" />
              </Field>
              <input v-model.number="weight" type="range" min="0" max="1" step="0.05" aria-label="Reweight, as a slider" class="h-6 w-40 accent-[var(--accent)]" />
              <button type="submit" class="btn" :disabled="weight === (osd.reweight ?? 1)"><Fa :icon="faScaleBalanced" /> Apply</button>
            </form>
            <p class="text-xs text-fg-muted">Every action asks first and runs as a task you can follow in the task log. OSDs are created and removed with Ceph's own tools.</p>
          </div>
        </section>
      </template>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Close</button>
    </template>
  </Modal>
</template>
