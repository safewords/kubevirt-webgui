<script setup lang="ts">
/** Add or edit a network device: the interface and the network it joins. */
import { computed } from 'vue'
import { faNetworkWired } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { useCluster } from '@/stores/cluster'
import { useWatch } from '@/stores/watch'
import FormDialog, { type FormField } from './FormDialog.vue'
import { copy, interfaceBinding, interfacesOf, MAC, networksOf, nextName, validName } from './spec'
import { updateTemplate } from './update'

const props = defineProps<{ ctx: ObjectContext; name?: string }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const cluster = useCluster()

const BINDINGS = ['masquerade', 'bridge', 'passt', 'sriov']
/** A binding this form does not offer, a plugin's for example: it is left as it is. */
const KEEP = 'keep'

const spec = computed(() => props.ctx.object?.spec?.template?.spec)
const find = () => interfacesOf(spec.value).find((i) => i.name === props.name)
const podTaken = computed(() => networksOf(spec.value).some((n) => n.pod && n.name !== props.name))
const multus = computed(() => cluster.has('k8s.cni.cncf.io'))
const nads = useWatch(() => (multus.value ? { apiVersion: 'k8s.cni.cncf.io/v1', resource: 'network-attachment-definitions', namespace: props.ctx.namespace } : null))

const blank = {
  name: nextName('net', [...interfacesOf(spec.value), ...networksOf(spec.value)].map((i) => i.name)),
  network: podTaken.value ? 'multus' : 'pod',
  nad: '',
  binding: podTaken.value ? 'bridge' : 'masquerade',
  model: 'virtio',
  mac: '',
  down: false,
}
let iface = find()
function current() {
  if (!props.name) return blank
  // Gone since: `submit` says so.
  iface = find() ?? iface
  const network = networksOf(spec.value).find((n) => n.name === props.name)
  return {
    name: props.name,
    network: network?.multus ? 'multus' : 'pod',
    nad: network?.multus?.networkName ?? '',
    binding: BINDINGS.find((b) => iface?.[b]) ?? KEEP,
    model: iface?.model ?? 'virtio',
    mac: iface?.macAddress ?? '',
    down: iface?.state === 'down',
  }
}

const MODELS = [
  { value: 'virtio', label: 'VirtIO (paravirtualized)' },
  { value: 'e1000e', label: 'Intel E1000E' },
  { value: 'e1000', label: 'Intel E1000' },
  { value: 'rtl8139', label: 'Realtek RTL8139' },
]

const fields = computed<FormField[]>(() => [
  {
    key: 'name',
    label: 'Name',
    type: 'text',
    visible: () => !props.name,
    validate: (v) => validName(v) ?? ([...interfacesOf(spec.value), ...networksOf(spec.value)].some((i) => i.name === v) ? 'This VM has a network device with that name' : null),
  },
  { key: 'model', label: 'Model', type: 'select', options: MODELS.some((m) => m.value === iface?.model) || !iface?.model ? MODELS : [...MODELS, { value: iface.model, label: iface.model }] },
  {
    key: 'network',
    label: 'Network',
    type: 'select',
    options: [
      { value: 'pod', label: `Pod network${podTaken.value ? ' (in use)' : ''}`, disabled: podTaken.value },
      { value: 'multus', label: `Multus attachment${multus.value ? '' : ' (Multus not installed)'}`, disabled: !multus.value },
    ],
    validate: (v) => (v === 'pod' && podTaken.value ? 'Only one device can use the pod network' : null),
  },
  {
    key: 'nad',
    label: 'Network attachment definition',
    type: 'text',
    placeholder: 'namespace/name or name',
    hint: nads.error.value ? 'The attachments could not be listed. Type the name of one.' : undefined,
    suggestions: nads.items.value.map((nad) => nad.metadata.name),
    visible: (v) => v.network === 'multus',
    validate: (v: string) => (v.trim() ? null : 'Choose a network attachment'),
  },
  {
    key: 'binding',
    label: 'Binding',
    type: 'select',
    hint: "Masquerade gives the guest a private address behind the pod's IP. Bridge hands the pod's IP to the guest, which prevents live migration on the pod network.",
    options: ({ network }) => [
      { value: 'masquerade', label: 'Masquerade (NAT)', disabled: network !== 'pod' },
      { value: 'bridge', label: 'Bridge' },
      { value: 'passt', label: 'passt' },
      { value: 'sriov', label: 'SR-IOV', disabled: network === 'pod' },
      ...(iface && !BINDINGS.some((b) => iface[b]) ? [{ value: KEEP, label: `As it is (${interfaceBinding(iface)})` }] : []),
    ],
  },
  { key: 'mac', label: 'MAC address', type: 'text', placeholder: 'auto', validate: (v: string) => (!v.trim() || MAC.test(v.trim()) ? null : 'Use aa:bb:cc:dd:ee:ff') },
  { key: 'down', label: 'Disconnect (link down)', type: 'checkbox' },
])

const submit = (v: Record<string, any>) =>
  updateTemplate(props.ctx, (now) => {
    const interfaces = copy(interfacesOf(now))
    const networks = copy(networksOf(now))
    let device = interfaces.find((i) => i.name === v.name)
    if (props.name && !device) throw new Error(`Somebody else has removed ${v.name}.`)
    if (!props.name) {
      if (device) throw new Error(`Somebody else has just added ${v.name}. Choose another name.`)
      device = { name: v.name }
      interfaces.push(device)
    }
    if (v.binding !== KEEP) {
      for (const key of [...BINDINGS, 'slirp', 'macvtap', 'binding']) if (key !== v.binding) delete device[key]
      device[v.binding] ??= {}
    }
    const put = (key: string, value: unknown) => (value ? (device[key] = value) : delete device[key])
    put('model', v.model)
    put('macAddress', v.mac.trim().toLowerCase().replaceAll('-', ':'))
    put('state', v.down && 'down')

    let network = networks.find((n) => n.name === v.name)
    if (!network) networks.push((network = { name: v.name }))
    if (v.network === 'pod') {
      delete network.multus
      network.pod ??= {}
    } else {
      delete network.pod
      network.multus = { ...network.multus, networkName: v.nad.trim() }
    }
    // Set when the last device was removed; without it there would be no network again.
    const autoattachPodInterface = now.domain?.devices?.autoattachPodInterface
    return { domain: { devices: { interfaces, ...(autoattachPodInterface === false ? { autoattachPodInterface: null } : {}) } }, networks }
  })
</script>

<template>
  <FormDialog
    :title="name ? `Edit network device ${name}` : 'Add network device'"
    :icon="faNetworkWired"
    :fields="fields"
    :current="current"
    :submit="submit"
    :submit-text="name ? 'Save' : 'Add'"
    @close="(values) => emit('close', !!values)"
  />
</template>
