<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { faRotate, faCircleInfo, faUsers, faHardDrive, faNetworkWired, faSnowflake } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { errorMessage, isRpcError } from '@/api/gateway'
import { vmApi } from '@/api/k8s'
import { condition } from '@/util/kubevirt'
import { bytes, dateTime } from '@/util/format'
import Gauge from '@/components/ui/Gauge.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'

const props = defineProps<{ ctx: ObjectContext }>()

const vmi = computed(() => props.ctx.related.vmi)
const running = computed(() => vmi.value?.status?.phase === 'Running')
const connected = computed(() => condition(vmi.value, 'AgentConnected')?.status === 'True')
const unsupported = computed(() => condition(vmi.value, 'UnsupportedAgent'))

const data = ref<{ os: any; users: any; filesystems: any } | null>(null)
const loading = ref(false)
const error = ref<{ message: string; status?: number } | null>(null)
const loadedAt = ref<number | null>(null)

/** The latest question asked. An answer to an earlier one is too late. */
let asked = 0
async function refresh() {
  if (!running.value || !connected.value) return
  const question = ++asked
  loading.value = true
  try {
    const answer = await vmApi.guest(props.ctx.namespace!, props.ctx.name)
    if (question !== asked) return
    data.value = answer
    loadedAt.value = Date.now()
    error.value = null
  } catch (e) {
    if (question === asked) error.value = { message: errorMessage(e), status: isRpcError(e) ? e.status : undefined }
  }
  if (question === asked) loading.value = false
}
watch(
  () => connected.value && vmi.value!.metadata.uid,
  () => {
    // What an agent before a restart said is not about this guest.
    asked++
    data.value = error.value = loadedAt.value = null
    loading.value = false
    void refresh()
  },
  { immediate: true },
)
const timer = setInterval(refresh, 30000)
onBeforeUnmount(() => clearInterval(timer))

const os = computed(() => (data.value?.os?.ok ? data.value.os.data : null))
const users = computed(() => (data.value?.users?.ok ? (data.value.users.data?.items ?? []) : []))
const filesystems = computed(() => (data.value?.filesystems?.ok ? (data.value.filesystems.data?.items ?? []) : []))
const interfaces = computed(() => vmi.value?.status?.interfaces ?? [])

function loginTime(value: number | undefined) {
  // The agent reports seconds, sometimes with a fractional part.
  return value ? dateTime(value * 1000) : '—'
}
</script>

<template>
  <div class="space-y-3 p-3">
    <Notice v-if="!running" kind="info" title="The VM is not running">Guest information is available while the VM runs.</Notice>
    <Notice v-else-if="!connected" kind="warning" title="The guest agent is not connected">
      Install and start <span class="mono">qemu-guest-agent</span> in the guest for its OS details, logged-in users, filesystems and addresses, and for consistent snapshots and soft reboot.
    </Notice>
    <template v-else>
      <div class="flex items-center gap-2">
        <button type="button" class="btn" :disabled="loading" @click="refresh"><Fa :icon="faRotate" :spin="loading" /> Refresh</button>
        <span v-if="loadedAt" class="text-xs text-fg-subtle">Updated {{ dateTime(loadedAt) }}</span>
      </div>
      <Notice v-if="unsupported?.status === 'True'" kind="warning">{{ unsupported.message || 'This guest agent version is not supported.' }}</Notice>
      <LoadError v-if="error" what="what the guest reports" :error="error" @retry="refresh" />

      <div class="grid gap-3 xl:grid-cols-2">
        <div class="card min-w-0">
          <h2 class="card-header"><Fa :icon="faCircleInfo" class="text-fg-muted" /> Operating system</h2>
          <dl v-if="os" class="kv p-3">
            <dt>Name</dt>
            <dd>{{ os.os?.prettyName ?? os.os?.name ?? '—' }}</dd>
            <dt>Version</dt>
            <dd>{{ os.os?.version ?? os.os?.versionId ?? '—' }}</dd>
            <dt>Kernel</dt>
            <dd class="mono">{{ os.os?.kernelRelease ?? '—' }}</dd>
            <dt>Architecture</dt>
            <dd>{{ os.os?.machine ?? '—' }}</dd>
            <dt>Hostname</dt>
            <dd class="mono">{{ os.hostname ?? '—' }}</dd>
            <dt>Timezone</dt>
            <dd>{{ os.timezone ?? '—' }}</dd>
            <dt>Agent version</dt>
            <dd>{{ os.guestAgentVersion ?? '—' }}</dd>
            <dt><Fa :icon="faSnowflake" class="mr-1" /> Filesystems</dt>
            <dd :class="os.fsFreezeStatus === 'frozen' ? 'text-warn' : ''">{{ os.fsFreezeStatus ?? 'thawed' }}</dd>
          </dl>
          <div v-else class="p-3 text-fg-subtle">{{ data?.os?.error ?? (loading ? 'Loading…' : 'No OS information') }}</div>
        </div>

        <div class="card min-w-0">
          <h2 class="card-header"><Fa :icon="faUsers" class="text-fg-muted" /> Logged-in users</h2>
          <ScrollArea label="Logged-in users" class="rounded-t-none border-0!"><table class="table-dense">
            <thead><tr><th>User</th><th>Domain</th><th>Since</th></tr></thead>
            <tbody>
              <tr v-for="(u, i) in users" :key="i">
                <td>{{ u.userName }}</td>
                <td class="text-fg-muted">{{ u.domain ?? '' }}</td>
                <td>{{ loginTime(u.loginTime) }}</td>
              </tr>
              <tr v-if="!users.length"><td colspan="3" class="h-12 text-center text-fg-subtle">{{ data?.users?.error ?? 'Nobody is logged in' }}</td></tr>
            </tbody>
          </table></ScrollArea>
        </div>

        <div class="card min-w-0 xl:col-span-2">
          <h2 class="card-header"><Fa :icon="faHardDrive" class="text-fg-muted" /> Filesystems</h2>
          <ScrollArea label="Filesystems" class="rounded-t-none border-0!"><table class="table-dense">
            <thead><tr><th>Mount point</th><th>Device</th><th>Type</th><th class="w-80">Usage</th></tr></thead>
            <tbody>
              <tr v-for="(fs, i) in filesystems" :key="i">
                <td class="mono">{{ fs.mountPoint }}</td>
                <td class="mono text-fg-muted">{{ fs.diskName }}{{ fs.disk?.[0]?.serial ? ` (${fs.disk[0].serial})` : '' }}</td>
                <td>{{ fs.fileSystemType }}</td>
                <td class="py-1">
                  <Gauge v-if="fs.totalBytes" label="Used" :value="(fs.usedBytes ?? 0) / fs.totalBytes" :detail="`${bytes(fs.usedBytes ?? 0)} of ${bytes(fs.totalBytes)}`" />
                  <span v-else class="text-fg-subtle">—</span>
                </td>
              </tr>
              <tr v-if="!filesystems.length"><td colspan="4" class="h-12 text-center text-fg-subtle">{{ data?.filesystems?.error ?? 'No filesystems reported' }}</td></tr>
            </tbody>
          </table></ScrollArea>
        </div>
      </div>
    </template>

    <div v-if="running" class="card">
      <h2 class="card-header"><Fa :icon="faNetworkWired" class="text-fg-muted" /> Network interfaces</h2>
      <ScrollArea label="Network interfaces" class="rounded-t-none border-0!"><table class="table-dense">
        <thead><tr><th>Name</th><th>Guest device</th><th>MAC</th><th>Addresses</th><th>Link</th><th>Reported by</th></tr></thead>
        <tbody>
          <tr v-for="(iface, i) in interfaces" :key="i">
            <td>{{ iface.name ?? '—' }}</td>
            <td class="mono">{{ iface.interfaceName ?? '—' }}</td>
            <td class="mono">{{ iface.mac ?? '—' }}</td>
            <td class="mono whitespace-normal">{{ (iface.ipAddresses ?? (iface.ipAddress ? [iface.ipAddress] : [])).join(', ') || '—' }}</td>
            <td :class="iface.linkState === 'down' ? 'text-warn' : ''">{{ iface.linkState ?? '—' }}</td>
            <td class="text-fg-muted">{{ iface.infoSource ?? '—' }}</td>
          </tr>
          <tr v-if="!interfaces.length"><td colspan="6" class="h-12 text-center text-fg-subtle">No interfaces reported</td></tr>
        </tbody>
      </table></ScrollArea>
    </div>
  </div>
</template>
