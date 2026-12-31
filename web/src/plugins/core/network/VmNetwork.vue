<script setup lang="ts">
/** A VM's network devices: what is configured, and what the guest reports. */
import { computed } from 'vue'
import type { ObjectContext } from '@/plugins/registry'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import OffsubnetNat from './OffsubnetNat.vue'
import { liveInstance, templateSpec } from '@/util/kubevirt'

const props = defineProps<{ ctx: ObjectContext }>()

const BINDINGS = ['masquerade', 'bridge', 'sriov', 'passt', 'slirp', 'macvtap']

/** A guest that has shut down leaves its instance, and its last addresses, behind. */
const running = computed(() => liveInstance(props.ctx.related.vmi))
const reported = computed<any[]>(() => (running.value ? props.ctx.related.vmi!.status?.interfaces ?? [] : []))

const rows = computed(() => {
  const spec = templateSpec(props.ctx.object ?? props.ctx.related.vmi)
  const interfaces: any[] = spec.domain?.devices?.interfaces ?? []
  const networks: any[] = spec.networks ?? []
  const names = new Set<string>([...interfaces, ...reported.value].map((i) => i.name).filter(Boolean))
  return [...names].map((name) => {
    const iface = interfaces.find((i) => i.name === name) ?? {}
    const { pod, multus } = networks.find((n) => n.name === name) ?? {}
    const live = reported.value.find((s) => s.name === name) ?? {}
    return {
      name,
      binding: iface.binding?.name ?? BINDINGS.find((b) => iface[b] !== undefined) ?? '—',
      source: pod ? `pod network${pod.vmNetworkCIDR ? ` (${pod.vmNetworkCIDR})` : ''}` : multus ? `Multus ${multus.networkName}${multus.default ? ' (default)' : ''}` : '—',
      model: iface.model ?? 'virtio',
      mac: live.mac ?? iface.macAddress ?? '—',
      fixedMac: !!iface.macAddress,
      ips: (live.ipAddresses ?? [live.ipAddress].filter(Boolean)) as string[],
      guestName: live.interfaceName ?? '—',
      infoSource: live.infoSource ?? '—',
      linkState: live.linkState ?? iface.state ?? '—',
      ports: (iface.ports ?? []) as any[],
    }
  })
})
const withPorts = computed(() => rows.value.filter((r) => r.ports.length))

const guestOnly = computed(() => reported.value.filter((s) => !s.name))
</script>

<template>
  <div class="space-y-3 p-3">
    <h2 class="panel-title">Network devices</h2>
    <ScrollArea label="Network devices">
      <table class="table-dense">
        <thead>
          <tr>
            <th>Device</th>
            <th>Binding</th>
            <th>Network</th>
            <th>Model</th>
            <th>MAC address</th>
            <th>IP addresses</th>
            <th>In guest</th>
            <th>Link</th>
            <th>Reported by</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.name">
            <td class="font-medium">{{ row.name }}</td>
            <td><span class="chip">{{ row.binding }}</span></td>
            <td>{{ row.source }}</td>
            <td>{{ row.model }}</td>
            <td class="mono" :title="row.fixedMac ? 'fixed in the VM definition' : 'assigned at start'">{{ row.mac }}{{ row.fixedMac ? ' ★' : '' }}</td>
            <td class="mono whitespace-normal">
              <span v-if="!row.ips.length" class="text-fg-subtle">{{ running ? 'none reported' : 'not running' }}</span>
              <span v-for="ip in row.ips" :key="ip" class="mr-2 inline-block">{{ ip }}</span>
            </td>
            <td class="mono">{{ row.guestName }}</td>
            <td :class="row.linkState === 'down' ? 'text-warn' : row.linkState === 'up' ? 'text-ok' : 'text-fg-subtle'">{{ row.linkState }}</td>
            <td class="text-fg-muted">{{ row.infoSource }}</td>
          </tr>
          <tr v-if="!rows.length"><td colspan="9" class="h-12 text-center text-fg-subtle">No network devices: the VM is isolated</td></tr>
        </tbody>
      </table>
    </ScrollArea>
    <p v-if="rows.some((r) => r.fixedMac)" class="text-xs text-fg-muted">★ This MAC address is fixed in the VM definition. Others are assigned at start.</p>
    <div v-if="withPorts.length" class="card">
      <h2 class="card-header">Declared ports</h2>
      <div class="p-3">
        <div v-for="row in withPorts" :key="row.name">
          <span class="font-medium">{{ row.name }}:</span>
          <span v-for="p in row.ports" :key="`${p.port}${p.protocol}`" class="chip ml-1">{{ p.name ? `${p.name} ` : '' }}{{ p.port }}/{{ p.protocol ?? 'TCP' }}</span>
        </div>
      </div>
    </div>
    <div v-if="guestOnly.length" class="card">
      <h2 class="card-header h-auto min-h-9 flex-wrap py-1.5">Guest-only interfaces <span class="font-normal text-fg-muted">(reported by the guest agent, not configured on the VM)</span></h2>
      <div class="p-3">
        <div v-for="(g, i) in guestOnly" :key="i" class="mono break-words">{{ g.interfaceName }} {{ g.mac }} {{ (g.ipAddresses ?? []).join(' ') }}</div>
      </div>
    </div>
    <Notice v-if="running && !rows.some((r) => r.infoSource.includes('guest-agent'))" kind="info">
      Guest interface names and extra addresses appear once the QEMU guest agent is running in the guest.
    </Notice>
    <OffsubnetNat v-if="rows.some((r) => r.binding === 'bridge' && r.source.startsWith('Multus'))" :ctx="ctx" />
  </div>
</template>
