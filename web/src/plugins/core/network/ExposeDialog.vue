<script setup lang="ts">
/** `virtctl expose`, as a dialog: a Service in front of a VM's launcher pod. */
import { computed, reactive, ref } from 'vue'
import { dump } from 'js-yaml'
import { faTowerBroadcast, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { k8s } from '@/api/k8s'
import { errorMessage } from '@/api/gateway'
import { isDnsLabel, toDnsLabel } from '@/util/format'
import { toast } from '@/services/dialogs'
import { parseIp } from './ip'
import { VM_NAME_LABEL } from './services'

const props = defineProps<{ namespace: string; vm: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

/** An emptied number field holds an empty string. */
interface PortRow {
  name: string
  port: number | ''
  targetPort: number | ''
  protocol: 'TCP' | 'UDP' | 'SCTP'
  nodePort: number | '' | null
}

const PRESETS = [
  { name: 'ssh', port: 22, protocol: 'TCP' as const, label: 'SSH' },
  { name: 'rdp', port: 3389, protocol: 'TCP' as const, label: 'RDP' },
  { name: 'http', port: 80, protocol: 'TCP' as const, label: 'HTTP' },
  { name: 'https', port: 443, protocol: 'TCP' as const, label: 'HTTPS' },
  { name: 'vnc', port: 5900, protocol: 'TCP' as const, label: 'VNC (guest)' },
]

const newPort = (name: string, port: number): PortRow => ({ name, port, targetPort: port, protocol: 'TCP', nodePort: null })
const ports = reactive<PortRow[]>([newPort('ssh', 22)])
const typedName = ref<string | null>(null)
/** What the first port is for, until someone names it. That end is never cut off a long name. */
const name = computed({
  get: () => {
    const what = toDnsLabel(ports[0]?.name ?? '').slice(0, 15).replace(/-+$/, '') || 'service'
    return typedName.value ?? `${props.vm.slice(0, 62 - what.length).replace(/-+$/, '')}-${what}`
  },
  set: (value) => (typedName.value = value),
})
const type = ref<'ClusterIP' | 'NodePort' | 'LoadBalancer'>('ClusterIP')
const loadBalancerIP = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

function preset(p: (typeof PRESETS)[number]) {
  if (ports.some((r) => r.port === p.port && r.protocol === p.protocol)) return
  ports.push(newPort(p.name, p.port))
}

/** A Service with several ports needs a name for each: a free one where none was given. */
const portNames = computed(() => {
  const taken = new Set(ports.map((p) => p.name))
  return ports.map((p) => {
    if (p.name) return p.name
    let i = 0
    while (taken.has(`port-${i}`)) i++
    taken.add(`port-${i}`)
    return `port-${i}`
  })
})

const service = computed(() => ({
  apiVersion: 'v1',
  kind: 'Service',
  metadata: {
    name: name.value,
    namespace: props.namespace,
    labels: { 'app.kubernetes.io/managed-by': 'kubevirt-webgui', 'kubevirt-webgui/exposes': props.vm },
    ...(type.value === 'LoadBalancer' && loadBalancerIP.value.trim() ? { annotations: { 'metallb.universe.tf/loadBalancerIPs': loadBalancerIP.value.trim() } } : {}),
  },
  spec: {
    type: type.value,
    selector: { [VM_NAME_LABEL]: props.vm },
    ports: ports.map((p, i) => ({
      name: portNames.value[i],
      port: Number(p.port),
      targetPort: Number(p.targetPort),
      protocol: p.protocol,
      ...(type.value !== 'ClusterIP' && p.nodePort ? { nodePort: Number(p.nodePort) } : {}),
    })),
  },
}))

const isPort = (n: number | '') => Number.isInteger(n) && Number(n) >= 1 && Number(n) <= 65535
const problems = computed(() => {
  const list: string[] = []
  if (!isDnsLabel(name.value)) list.push('the name takes lowercase letters, digits and dashes, up to 63 characters')
  if (!ports.length) list.push('add at least one port')
  if (type.value === 'LoadBalancer') for (const ip of loadBalancerIP.value.split(',').map((s) => s.trim())) if (ip && !parseIp(ip)) list.push(`“${ip}” is not an IP address`)
  const names = new Set<string>()
  const numbers = new Set<string>()
  for (const p of ports) {
    if (!isPort(p.port) || !isPort(p.targetPort)) list.push('ports must be whole numbers from 1 to 65535')
    if (type.value !== 'ClusterIP' && p.nodePort && !isPort(p.nodePort)) list.push('node ports must be whole numbers from 1 to 65535')
    if (p.name && !isDnsLabel(p.name)) list.push(`the port name “${p.name}” takes lowercase letters, digits and dashes`)
    if (p.name && names.has(p.name)) list.push('port names must be unique')
    names.add(p.name)
    const number = `${p.port}/${p.protocol}`
    if (numbers.has(number)) list.push(`port ${number} is there twice`)
    numbers.add(number)
  }
  return [...new Set(list)]
})
/** The range is the cluster's to set, so an unusual port is only pointed out. */
const unusual = computed(() => type.value !== 'ClusterIP' && ports.some((p) => p.nodePort && isPort(p.nodePort) && (p.nodePort < 30000 || p.nodePort > 32767)))

async function save() {
  error.value = null
  busy.value = true
  try {
    await k8s.create({ apiVersion: 'v1', resource: 'services', namespace: props.namespace }, service.value)
    toast('success', 'Service created', `${props.namespace}/${name.value}`)
    emit('close', true)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="`Expose ${vm}`" :icon="faTowerBroadcast" width="820px" @close="emit('close')">
    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div class="min-w-0 space-y-3">
        <Notice v-if="error" kind="error">{{ error }}</Notice>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field v-slot="field" label="Service name"><input v-bind="field" v-model="name" class="input mono" /></Field>
          <Field v-slot="field" label="Type">
            <select v-bind="field" v-model="type" class="input">
              <option value="ClusterIP">ClusterIP: inside the cluster</option>
              <option value="NodePort">NodePort: on every node's address</option>
              <option value="LoadBalancer">LoadBalancer: its own external address</option>
            </select>
          </Field>
        </div>
        <Field v-if="type === 'LoadBalancer'" v-slot="field" label="Requested address (optional, MetalLB)">
          <input v-bind="field" v-model="loadBalancerIP" class="input mono" placeholder="assigned from the pool" />
        </Field>
        <div role="group" aria-label="Ports">
          <div class="mb-1 flex flex-wrap items-center gap-1">
            <span class="label mr-2 mb-0">Ports</span>
            <button v-for="p in PRESETS" :key="p.name" type="button" class="btn btn-sm btn-ghost" @click="preset(p)">{{ p.label }}</button>
            <button type="button" class="btn btn-sm btn-ghost ml-auto" @click="ports.push(newPort('', 8080))"><Fa :icon="faPlus" /> Add port</button>
          </div>
          <div v-for="(p, i) in ports" :key="i" role="group" :aria-label="`Port ${i + 1}`" class="mb-3 grid grid-cols-2 items-end gap-2 sm:mb-1 sm:grid-cols-[minmax(0,1fr)_80px_80px_80px_90px_auto]">
            <label><span class="text-xs text-fg-muted" :class="{ 'sm:sr-only': i }">Name</span><input v-model="p.name" class="input mono" :placeholder="portNames[i]" /></label>
            <label><span class="text-xs text-fg-muted" :class="{ 'sm:sr-only': i }">Port</span><input v-model.number="p.port" type="number" min="1" max="65535" class="input tabular-nums" /></label>
            <label><span class="text-xs text-fg-muted" :class="{ 'sm:sr-only': i }">Guest port</span><input v-model.number="p.targetPort" type="number" min="1" max="65535" class="input tabular-nums" /></label>
            <label><span class="text-xs text-fg-muted" :class="{ 'sm:sr-only': i }">Protocol</span><select v-model="p.protocol" class="input"><option>TCP</option><option>UDP</option><option>SCTP</option></select></label>
            <label v-if="type !== 'ClusterIP'"><span class="text-xs text-fg-muted" :class="{ 'sm:sr-only': i }">Node port</span><input v-model.number="p.nodePort" type="number" min="1" max="65535" class="input tabular-nums" placeholder="auto" /></label>
            <span v-else />
            <button type="button" class="btn btn-ghost btn-sm justify-self-end" :aria-label="`Remove port ${i + 1}`" @click="ports.splice(i, 1)"><Fa :icon="faTrash" /></button>
          </div>
        </div>
        <Notice kind="info">
          Traffic reaches the guest through its launcher pod. With masquerade networking (the default) that just works; with bridge binding the guest's own address is used and the Service may not route to it.
        </Notice>
        <Notice v-if="problems.length" kind="warning">{{ problems.join('; ') }}</Notice>
        <Notice v-else-if="unusual" kind="info">Clusters usually hand out node ports from 30000 to 32767. Another one works only if this cluster is set up for it.</Notice>
      </div>
      <div class="flex min-h-0 min-w-0 flex-col">
        <h3 class="label">Service</h3>
        <ScrollArea label="Generated Service" class="min-h-[280px] flex-1 p-2"><pre class="mono text-[11.5px] leading-snug">{{ dump(service, { noRefs: true }) }}</pre></ScrollArea>
      </div>
    </div>
    <template #footer>
      <button type="button" class="btn" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || problems.length > 0" @click="save">Create service</button>
    </template>
  </Modal>
</template>
