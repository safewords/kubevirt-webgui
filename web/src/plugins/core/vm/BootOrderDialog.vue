<script setup lang="ts">
/** Boot order across disks and network devices, reordered by hand. */
import { nextTick, ref } from 'vue'
import { faListOl, faArrowUp, faArrowDown, faHardDrive, faCompactDisc, faNetworkWired } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { useSaving } from './saving'
import { copy, diskBus, diskType, disksOf, interfacesOf } from './spec'
import { updateTemplate } from './update'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()

interface Entry {
  id: string
  kind: 'disk' | 'cdrom' | 'nic'
  name: string
  label: string
  enabled: boolean
  order: number
}

/** The devices as they are defined now, the first to boot from first. */
function read(): Entry[] {
  const spec = props.ctx.object?.spec?.template?.spec
  const disks = disksOf(spec).map((d) => {
    const cdrom = diskType(d) === 'cdrom'
    return { id: `disk/${d.name}`, kind: cdrom ? ('cdrom' as const) : ('disk' as const), name: d.name, label: `${cdrom ? 'CD/DVD' : 'Disk'} ${d.name} (${diskBus(d)})`, enabled: !!d.bootOrder, order: d.bootOrder ?? Infinity }
  })
  const nics = interfacesOf(spec).map((i) => ({ id: `nic/${i.name}`, kind: 'nic' as const, name: i.name, label: `Network ${i.name} (PXE)`, enabled: !!i.bootOrder, order: i.bootOrder ?? Infinity }))
  return [...disks, ...nics].sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.enabled ? a.order - b.order : 0))
}

let opened = read()
const entries = ref(copyOf(opened))
const list = ref<HTMLElement | null>(null)
const said = ref('')
const moved = ref(false)
const { busy, error, saving } = useSaving()

function copyOf(from: Entry[]): Entry[] {
  return from.map((entry) => ({ ...entry }))
}

async function move(index: number, delta: number) {
  const [entry] = entries.value.splice(index, 1)
  entries.value.splice(index + delta, 0, entry)
  said.value = `${entry.label} is now number ${index + delta + 1} of ${entries.value.length}`
  // Its row was taken out and put back, and the focus with it.
  await nextTick()
  const [up, down] = list.value!.children[index + delta].querySelectorAll('button')
  const pressed = delta < 0 ? up : down
  ;(pressed.disabled ? (delta < 0 ? down : up) : pressed).focus()
}

async function save() {
  const now = read()
  moved.value = JSON.stringify(now) !== JSON.stringify(opened)
  opened = now
  if (moved.value) {
    const gone = entries.value.filter((e) => now.some((n) => n.id === e.id))
    entries.value = [...gone, ...copyOf(now).filter((n) => !gone.some((e) => e.id === n.id))]
    return
  }
  const saved = await saving(() =>
    updateTemplate(props.ctx, (current) => {
      const disks = copy(disksOf(current))
      const interfaces = copy(interfacesOf(current))
      for (const device of [...disks, ...interfaces]) delete device.bootOrder
      entries.value
        .filter((e) => e.enabled)
        .forEach((e, index) => {
          const device = (e.kind === 'nic' ? interfaces : disks).find((d: any) => d.name === e.name)
          if (device) device.bootOrder = index + 1
        })
      return { domain: { devices: { disks, ...(interfaces.length ? { interfaces } : {}) } } }
    }),
  )
  if (saved) emit('close', true)
}
</script>

<template>
  <Modal title="Boot order" :icon="faListOl" width="500px" :closable="!busy" @close="emit('close')">
    <p class="mb-3 text-fg-muted">Tick the devices to boot from and arrange them; the first bootable device wins. With none ticked, the firmware's default order is used.</p>
    <ol v-if="entries.length" ref="list" class="overflow-hidden rounded-md border border-line">
      <li v-for="(entry, index) in entries" :key="entry.id" class="flex min-h-9 items-center gap-2.5 border-b border-line/60 px-2.5 last:border-b-0">
        <label class="flex min-w-0 flex-1 items-center gap-2.5">
          <input v-model="entry.enabled" type="checkbox" class="accent-[var(--accent)]" />
          <span class="w-5 shrink-0 text-right text-fg-subtle tabular-nums">{{ entry.enabled ? entries.filter((e, i) => e.enabled && i <= index).length : '' }}</span>
          <Fa :icon="{ nic: faNetworkWired, cdrom: faCompactDisc, disk: faHardDrive }[entry.kind]" class="w-4 shrink-0 text-fg-muted" />
          <span class="min-w-0 break-words" :class="entry.enabled ? '' : 'text-fg-muted'">{{ entry.label }}</span>
        </label>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="index === 0" :aria-label="`Move up ${entry.label}`" title="Move up" @click="move(index, -1)"><Fa :icon="faArrowUp" /></button>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="index === entries.length - 1" :aria-label="`Move down ${entry.label}`" title="Move down" @click="move(index, 1)"><Fa :icon="faArrowDown" /></button>
      </li>
    </ol>
    <Notice v-else kind="empty">No disks or network devices</Notice>
    <p class="sr-only" role="status">{{ said }}</p>
    <Notice v-if="moved" kind="warning" class="mt-3" title="Somebody else changed the devices or their order" role="alert">Check the list, then press Save again.</Notice>
    <Notice v-if="error" kind="error" class="mt-3" role="alert">{{ error }}</Notice>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy" @click="save">{{ busy ? 'Saving…' : 'Save' }}</button>
    </template>
  </Modal>
</template>
