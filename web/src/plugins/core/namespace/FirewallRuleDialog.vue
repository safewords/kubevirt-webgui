<script setup lang="ts">
/**
 * A Proxmox-firewall-style rule, written as a NetworkPolicy.
 *
 * Kubernetes policies only allow: selecting a pod for a direction makes
 * everything not allowed in that direction denied. The dialog says so.
 */
import { computed, reactive, ref } from 'vue'
import { dump } from 'js-yaml'
import { faShieldHalved, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { useInventory } from '@/plugins/core/inventory'
import { parseCidr, parseIp, within } from '@/plugins/core/network/ip'
import { isDnsLabel, toDnsLabel, randomSuffix } from '@/util/format'
import { toast } from '@/services/dialogs'

const props = defineProps<{ namespace: string; vm?: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()

type PeerKind = 'any' | 'cidr' | 'namespace' | 'pods' | 'vm'
interface Peer {
  kind: PeerKind
  cidr: string
  except: string
  namespace: string
  podLabels: string
  vm: string
}
interface Port {
  protocol: 'TCP' | 'UDP' | 'SCTP'
  port: string
}
const newPeer = (kind: PeerKind): Peer => ({ kind, cidr: '', except: '', namespace: '', podLabels: '', vm: '' })

/** With the one it was opened for, which may be an instance nobody defined, or not be listed yet. */
const vms = computed(() => [...new Set([...(props.vm ? [props.vm] : []), ...inv.vms.filter((v) => v.metadata.namespace === props.namespace).map((v) => v.metadata.name)])])

const target = ref<string>(props.vm ?? '')
const direction = ref<'in' | 'out'>('in')
const comment = ref('')
const suffix = randomSuffix(4)
const typedName = ref<string | null>(null)
/** Says what the rule is for until someone names it. The end that makes it unique is never cut off. */
const name = computed({
  get: () => typedName.value ?? `${toDnsLabel(`fw-${target.value || 'vms'}`).slice(0, 53).replace(/-+$/, '')}-${direction.value}-${suffix}`,
  set: (value) => (typedName.value = value),
})
const peers = reactive<Peer[]>([newPeer('any')])
const ports = reactive<Port[]>([{ protocol: 'TCP', port: '22' }])
const busy = ref(false)
const error = ref<string | null>(null)
const side = computed(() => (direction.value === 'in' ? 'Source' : 'Destination'))

const PRESETS: Array<{ label: string; protocol: Port['protocol']; port: string }> = [
  { label: 'SSH', protocol: 'TCP', port: '22' },
  { label: 'RDP', protocol: 'TCP', port: '3389' },
  { label: 'HTTP', protocol: 'TCP', port: '80' },
  { label: 'HTTPS', protocol: 'TCP', port: '443' },
  { label: 'DNS', protocol: 'UDP', port: '53' },
  { label: 'VNC', protocol: 'TCP', port: '5900' },
]

const list = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean)

/** `null` unless there is at least one: no labels at all would mean every pod. */
function parseLabels(text: string): Record<string, string> | null {
  const pairs = list(text).map((part) => part.split('=').map((s) => s.trim()))
  return pairs.length && pairs.every((pair) => pair.length === 2 && pair[0]) ? Object.fromEntries(pairs) : null
}

function peerSpec(peer: Peer): object | null {
  switch (peer.kind) {
    case 'any':
      return null
    case 'cidr':
      return { ipBlock: { cidr: peer.cidr.trim(), ...(peer.except.trim() ? { except: list(peer.except) } : {}) } }
    case 'namespace':
      return { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': peer.namespace.trim() } } }
    case 'pods':
      return { podSelector: { matchLabels: parseLabels(peer.podLabels) ?? {} } }
    case 'vm':
      return { podSelector: { matchLabels: { 'vm.kubevirt.io/name': peer.vm } } }
  }
}

function portSpec({ protocol, port }: Port) {
  const value = port.trim()
  if (!value) return { protocol }
  const range = value.match(/^(\d+)-(\d+)$/)
  if (range) return { protocol, port: Number(range[1]), endPort: Number(range[2]) }
  return { protocol, port: /^\d+$/.test(value) ? Number(value) : value }
}

const policy = computed(() => {
  const selectedPeers = peers.map(peerSpec)
  const rule: Record<string, unknown> = {}
  if (!selectedPeers.includes(null)) rule[direction.value === 'in' ? 'from' : 'to'] = selectedPeers
  if (ports.length) rule.ports = ports.map(portSpec)
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: {
      name: name.value,
      namespace: props.namespace,
      labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui' },
      ...(comment.value.trim() ? { annotations: { 'kubevirt-webgui/comment': comment.value.trim() } } : {}),
    },
    spec: {
      podSelector: { matchLabels: target.value ? { 'vm.kubevirt.io/name': target.value } : { 'kubevirt.io': 'virt-launcher' } },
      policyTypes: [direction.value === 'in' ? 'Ingress' : 'Egress'],
      [direction.value === 'in' ? 'ingress' : 'egress']: [rule],
    },
  }
})

const yaml = computed(() => dump(policy.value, { noRefs: true, lineWidth: 120 }))

function rangeProblem(text: string): string | null {
  if (parseCidr(text)) return null
  const ip = parseIp(text)
  return ip ? `${text} needs a prefix length: ${text}/${ip.bits} is this one address` : `“${text}” is not an IP range such as 10.0.0.0/8 or 2001:db8::/32`
}
function peerProblem(peer: Peer): string | null {
  if (peer.kind === 'cidr') {
    const wrong = [peer.cidr.trim(), ...list(peer.except)].map(rangeProblem).find(Boolean)
    if (wrong) return wrong
    const outside = list(peer.except).find((e) => !within(parseCidr(e)!, parseCidr(peer.cidr.trim())!))
    if (outside) return `${outside} is not a part of ${peer.cidr.trim()}, so it cannot be an exception to it`
  }
  if (peer.kind === 'namespace' && !peer.namespace.trim()) return 'choose a namespace'
  if (peer.kind === 'pods' && !parseLabels(peer.podLabels)) return 'give the pod labels as key=value, separated by commas'
  if (peer.kind === 'vm' && !peer.vm) return 'choose a VM'
  return null
}
const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535
/** A port's name, as a container declares it. */
const isPortName = (text: string) => /^(?=.*[a-z])(?!.*--)[a-z0-9]([a-z0-9-]{0,13}[a-z0-9])?$/.test(text)
function portProblem({ port }: Port): string | null {
  const text = port.trim()
  if (!text || isPort(text) || isPortName(text)) return null
  const [from, to, more] = text.split('-')
  if (to !== undefined && more === undefined && isPort(from) && isPort(to)) return Number(from) <= Number(to) ? null : `the range ${text} ends before it starts`
  return `“${text}” is not a port (1 to 65535), a range or a port name`
}

const problems = computed(() =>
  [
    isDnsLabel(name.value) ? null : 'the name takes lowercase letters, digits and dashes, up to 63 characters',
    peers.length > 1 && peers.some((p) => p.kind === 'any') ? `“Any” already covers every address: remove it, or the other ${side.value.toLowerCase()}s` : null,
    ...peers.map(peerProblem),
    ...ports.map(portProblem),
  ].filter(Boolean),
)

async function save() {
  error.value = null
  busy.value = true
  try {
    await k8s.create({ apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: props.namespace }, policy.value)
    toast('success', 'Firewall rule created', `${props.namespace}/${name.value}`)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="`Add firewall rule in ${namespace}`" :icon="faShieldHalved" width="880px" @close="emit('close')">
    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div class="min-w-0 space-y-3">
        <Notice v-if="error" kind="error">{{ error }}</Notice>
        <div class="grid gap-3 sm:grid-cols-3">
          <Field v-slot="field" label="Direction">
            <select v-bind="field" v-model="direction" class="input">
              <option value="in">IN (ingress)</option>
              <option value="out">OUT (egress)</option>
            </select>
          </Field>
          <Field v-slot="field" label="Action">
            <select v-bind="field" class="input" disabled><option>ACCEPT</option></select>
          </Field>
          <Field v-slot="field" label="Applies to">
            <select v-bind="field" v-model="target" class="input">
              <option value="">All VMs in {{ namespace }}</option>
              <option v-for="v in vms" :key="v" :value="v">VM {{ v }}</option>
            </select>
          </Field>
        </div>

        <div role="group" :aria-label="side">
          <div class="mb-1 flex items-center">
            <span class="label mb-0">{{ side }}</span>
            <button type="button" class="btn btn-sm btn-ghost ml-auto" @click="peers.push(newPeer('cidr'))"><Fa :icon="faPlus" /> Add {{ side.toLowerCase() }}</button>
          </div>
          <div v-for="(peer, i) in peers" :key="i" class="mb-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
            <select v-model="peer.kind" class="input" :aria-label="`${side} ${i + 1}: kind`">
              <option value="any">Any</option>
              <option value="cidr">IP / CIDR</option>
              <option value="namespace">Namespace</option>
              <option value="pods">Pods with labels</option>
              <option value="vm">VM in {{ namespace }}</option>
            </select>
            <button type="button" class="btn btn-ghost btn-sm sm:order-last" :aria-label="`Remove ${side.toLowerCase()} ${i + 1}`" :disabled="peers.length === 1" @click="peers.splice(i, 1)"><Fa :icon="faTrash" /></button>
            <div class="col-span-2 sm:col-span-1">
              <div v-if="peer.kind === 'any'" class="flex h-full items-center text-fg-muted">any address</div>
              <div v-else-if="peer.kind === 'cidr'" class="grid gap-2 sm:grid-cols-2">
                <input v-model="peer.cidr" class="input mono" placeholder="10.0.0.0/8" :aria-label="`${side} ${i + 1}: IP range`" />
                <input v-model="peer.except" class="input mono" placeholder="except (comma-separated)" :aria-label="`${side} ${i + 1}: except these ranges`" />
              </div>
              <input v-else-if="peer.kind === 'namespace'" v-model="peer.namespace" class="input mono" placeholder="namespace name" list="fw-namespaces" :aria-label="`${side} ${i + 1}: namespace`" />
              <input v-else-if="peer.kind === 'pods'" v-model="peer.podLabels" class="input mono" placeholder="app=web,tier=frontend" :aria-label="`${side} ${i + 1}: pod labels`" />
              <select v-else v-model="peer.vm" class="input" :aria-label="`${side} ${i + 1}: VM`">
                <option value="" disabled>choose a VM</option>
                <option v-for="v in vms" :key="v" :value="v">{{ v }}</option>
              </select>
            </div>
          </div>
          <datalist id="fw-namespaces"><option v-for="ns in inv.reachableNamespaces" :key="ns" :value="ns" /></datalist>
        </div>

        <div role="group" aria-label="Ports">
          <div class="mb-1 flex flex-wrap items-center gap-1">
            <span class="label mr-2 mb-0">Ports</span>
            <button v-for="p in PRESETS" :key="p.label" type="button" class="btn btn-sm btn-ghost" @click="ports.push({ protocol: p.protocol, port: p.port })">{{ p.label }}</button>
            <button type="button" class="btn btn-sm btn-ghost ml-auto" @click="ports.push({ protocol: 'TCP', port: '' })"><Fa :icon="faPlus" /> Add port</button>
          </div>
          <div v-for="(port, i) in ports" :key="i" class="mb-2 grid grid-cols-[90px_minmax(0,1fr)_auto] gap-2">
            <select v-model="port.protocol" class="input" :aria-label="`Port ${i + 1}: protocol`">
              <option>TCP</option>
              <option>UDP</option>
              <option>SCTP</option>
            </select>
            <input v-model="port.port" class="input mono" placeholder="port, range 8000-8080, or empty for all" :aria-label="`Port ${i + 1}: number, range or name`" />
            <button type="button" class="btn btn-ghost btn-sm" :aria-label="`Remove port ${i + 1}`" @click="ports.splice(i, 1)"><Fa :icon="faTrash" /></button>
          </div>
          <p v-if="!ports.length" class="text-xs text-fg-muted">No ports: every port and protocol is allowed.</p>
          <p class="mt-1 text-xs text-fg-muted">NetworkPolicy has no ICMP rules; ping is governed by the CNI's own defaults (Cilium allows ICMP only with its own policies).</p>
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <Field v-slot="field" label="Rule name"><input v-bind="field" v-model="name" class="input mono" /></Field>
          <Field v-slot="field" label="Comment"><input v-bind="field" v-model="comment" class="input" /></Field>
        </div>

        <Notice kind="info">
          Rules only <b>allow</b>. As soon as any policy selects a VM for {{ direction === 'in' ? 'ingress' : 'egress' }}, all other {{ direction === 'in' ? 'incoming' : 'outgoing' }} traffic to it is dropped, like enabling the Proxmox firewall with policy DROP.
          <template v-if="direction === 'out'"> Remember to allow DNS (UDP 53) for egress rules.</template>
        </Notice>
        <Notice v-if="problems.length" kind="warning">{{ problems.join('; ') }}</Notice>
      </div>
      <div class="flex min-h-0 min-w-0 flex-col">
        <h3 class="label">Generated NetworkPolicy</h3>
        <ScrollArea label="Generated NetworkPolicy" class="min-h-[320px] flex-1 p-2"><pre class="mono text-[11.5px] leading-snug">{{ yaml }}</pre></ScrollArea>
      </div>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || problems.length > 0" @click="save">Add rule</button>
    </template>
  </Modal>
</template>
