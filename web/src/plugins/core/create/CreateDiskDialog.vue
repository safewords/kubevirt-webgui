<script setup lang="ts">
/**
 * Create: Disk — a DataVolume from nothing, a URL, a registry, another disk,
 * or a file from this computer. Also used for the image library's "Download
 * from URL" and "Upload" (with `imageType` set and the source fixed).
 */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { faHardDrive, faCloudArrowDown, faUpload, faCheck } from '@fortawesome/free-solid-svg-icons'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { gateway, errorMessage } from '@/api/gateway'
import { openTaskLog } from '@/services/dialogs'
import { useInventory } from '@/plugins/core/inventory'
import { bytes, isDnsLabel } from '@/util/format'
import { routeTo } from '@/util/nav'
import FormRow from './FormRow.vue'
import NamespaceSelect from './NamespaceSelect.vue'
import { ensureNamespace } from './namespaces'
import StorageClassSelect from './StorageClassSelect.vue'
import { useDiscard } from './discard'
import { claimGibFor, dataVolume, exactGibFor, formatHint, imageNamespace, isArchive, nameFromUrl, pvcGib, useImageProbe, type ImageType } from './helpers'
import { startUpload } from './uploads'

type Source = 'blank' | 'http' | 'registry' | 'pvc' | 'upload'

const props = defineProps<{
  /** Fix the source, as the image library's buttons do. */
  source?: Source
  /** Label the disk for the image library. */
  imageType?: ImageType | null
  namespace?: string
}>()
const emit = defineEmits<{ close: [result?: unknown] }>()

const router = useRouter()
const inv = useInventory()

const library = computed(() => props.imageType !== undefined)
const source = ref<Source>(props.source ?? 'blank')
const namespace = ref(props.namespace ?? (library.value ? imageNamespace.value : inv.reachableNamespaces.includes('default') ? 'default' : (inv.reachableNamespaces[0] ?? 'default')))
const name = ref('')
const nameTouched = ref(false)
const sizeGib = ref(10)
const sizeTouched = ref(false)
const storageClass = ref<string | null>(null)
const url = ref('')
const registry = ref('')
const clone = ref('')
const file = ref<File | null>(null)
const imageType = ref<ImageType | ''>(props.imageType ?? '')
const typeTouched = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const uid = useId()
const { touch, leave } = useDiscard(library.value && source.value === 'upload' ? 'this upload' : library.value ? 'this download' : 'this disk', () => emit('close'))

const title = computed(() =>
  library.value ? (source.value === 'upload' ? 'Upload image' : 'Download image from URL') : 'Create: Disk',
)
const icon = computed(() => (source.value === 'upload' ? faUpload : source.value === 'http' ? faCloudArrowDown : faHardDrive))

// Suggest a name, a type and a size from what is being imported, until the person edits them.
function suggest(from: string, type: ImageType) {
  if (!nameTouched.value) name.value = nameFromUrl(from)
  suggestType(type)
}
function suggestType(type: ImageType) {
  if (library.value && !typeTouched.value) imageType.value = type
}
watch(url, (value) => suggest(value, /\.iso(\.(xz|gz))?([?#]|$)/i.test(value) ? 'iso' : 'disk'))
// Every upload is put in the library, so it has to be something there.
watch(source, (value, before) => {
  if (library.value || typeTouched.value) return
  if (value === 'upload') imageType.value = 'disk'
  else if (before === 'upload') imageType.value = ''
})
// The server reads the start of the file: its exact size and, for qcow2, the
// virtual size it expands to.
const { probe, probing, failure: probeFailure } = useImageProbe(computed(() => (source.value === 'http' ? url.value : '')))
watch(probe, (found) => {
  if (!found) return
  if (found.virtualSize && !sizeTouched.value) sizeGib.value = exactGibFor(found.virtualSize)
  // A compressed file does not say what is inside; its name may.
  if (!['xz', 'gzip', 'zstd'].includes(found.format)) suggestType(found.format === 'iso' ? 'iso' : 'disk')
})
const probeHint = computed(() => {
  if (source.value !== 'http') return null
  if (probing.value) return 'Reading the image’s size…'
  if (probeFailure.value) return `Could not read the image’s size (${probeFailure.value}); size it by hand.`
  const found = probe.value
  if (!found) return null
  const file = found.fileSize ? bytes(found.fileSize) : 'unknown size'
  if (found.virtualSize && found.virtualSize !== found.fileSize) return `${found.format}, ${file} expanding to ${bytes(found.virtualSize)}: needs ${exactGibFor(found.virtualSize)} GiB.`
  if (found.virtualSize) return `${found.format}, ${file}: needs ${exactGibFor(found.virtualSize)} GiB.`
  return `${found.format}, ${file}: the size inside is only known once downloaded. Size it for the expanded image.`
})

watch(file, (value) => {
  if (!value) return
  suggest(value.name, /\.iso(\.(xz|gz))?$/i.test(value.name) ? 'iso' : 'disk')
  if (!sizeTouched.value) sizeGib.value = claimGibFor(value.size)
})
const cloneGib = computed(() => pvcGib(inv.pvcs.find((p) => `${p.metadata.namespace}/${p.metadata.name}` === clone.value)))
watch(cloneGib, (gibs) => {
  if (sizeGib.value < gibs) sizeGib.value = gibs
})

const selectedFormat = computed(() => (source.value === 'http' ? formatHint(url.value) : formatHint(file.value!.name)))
const compressedOrConverted = computed(() => {
  const n = (source.value === 'upload' ? file.value?.name : url.value)?.toLowerCase() ?? ''
  return /\.(qcow2|vmdk|vhdx?)(\.(xz|gz))?$/.test(n.split(/[?#]/)[0]) || /\.(xz|gz)$/.test(n.split(/[?#]/)[0])
})

/** What is wrong with each field. A field not filled in yet is only told so after a try. */
const tried = ref(false)
const missing = computed(() => {
  const m: Record<string, string> = {}
  if (!namespace.value) m.namespace = 'Choose a namespace'
  if (!name.value) m.name = 'A name is required'
  if (source.value === 'http' && !url.value) m.source = 'Enter the address of the image'
  if (source.value === 'registry' && !registry.value) m.source = 'Enter a container image'
  if (source.value === 'pvc' && !clone.value) m.source = 'Choose a disk to clone'
  if (source.value === 'upload' && !file.value) m.source = 'Choose a file'
  if ((library.value || source.value === 'upload') && !imageType.value) m.imageType = 'Choose whether this is an ISO or a disk image'
  return m
})
const wrong = computed(() => {
  const w: Record<string, string> = {}
  if (namespace.value && !isDnsLabel(namespace.value)) w.namespace = 'invalid'
  if (name.value && !isDnsLabel(name.value)) w.name = 'The name must be lowercase letters, digits and dashes, at most 63 characters'
  else if (inv.pvcs.some((p) => p.metadata.namespace === namespace.value && p.metadata.name === name.value)) w.name = `A disk named ${name.value} already exists in ${namespace.value}`
  if (!(sizeGib.value > 0)) w.size = 'The size must be more than 0'
  else if (source.value === 'upload' && file.value && sizeGib.value * 1024 ** 3 < file.value.size) w.size = `The disk must be at least as large as the file (${bytes(file.value.size)})`
  else if (source.value === 'pvc' && sizeGib.value < cloneGib.value) w.size = `The disk must be at least as large as the one it copies (${cloneGib.value} GiB)`
  if (source.value === 'http' && url.value && !/^https?:\/\/\S+$/.test(url.value)) w.source = 'The address must start with http:// or https://'
  else if (source.value === 'http' && isArchive(url.value)) w.source = formatHint(url.value)!
  if (source.value === 'upload' && file.value && !file.value.size) w.source = 'This file is empty'
  else if (source.value === 'upload' && file.value && isArchive(file.value.name)) w.source = formatHint(file.value.name)!
  return w
})
const errorAt = (field: string) => wrong.value[field] ?? (tried.value ? missing.value[field] : null)

function pickFile(event: Event) {
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
}

const form = ref<HTMLElement | null>(null)
async function submit() {
  if (busy.value) return
  if (Object.keys({ ...missing.value, ...wrong.value }).length) {
    // Say what is missing, and go to it.
    tried.value = true
    await nextTick()
    form.value!.querySelector<HTMLElement>('[aria-invalid=true], [data-invalid] input')!.focus()
    return
  }
  error.value = null
  busy.value = true
  const type = imageType.value || null
  try {
    await ensureNamespace(namespace.value)
    if (source.value === 'upload') {
      await startUpload(file.value!, { namespace: namespace.value, name: name.value, imageType: type, storageClass: storageClass.value, diskSize: `${sizeGib.value}Gi` })
      if (library.value) imageNamespace.value = namespace.value
      emit('close', { upload: true })
      if (library.value) router.push({ name: 'datacenter', params: { panel: 'images' } })
      return
    }
    const [cloneNs, cloneName] = clone.value.split('/')
    const body = dataVolume({
      name: name.value,
      namespace: namespace.value,
      sizeGib: sizeGib.value,
      storageClass: storageClass.value,
      imageType: type,
      source:
        source.value === 'http'
          ? { type: 'http', url: url.value }
          : source.value === 'registry'
            ? { type: 'registry', url: registry.value }
            : source.value === 'pvc'
              ? { type: 'pvc', namespace: cloneNs, name: cloneName }
              : { type: 'blank' },
    })
    const result = await gateway.call<{ task: string }>('datavolume.create', { body })
    // The library shows the namespace its newest image went to.
    if (library.value) imageNamespace.value = namespace.value
    openTaskLog(result.task)
    emit('close', result)
    router.push(library.value ? { name: 'datacenter', params: { panel: 'images' } } : routeTo({ kind: 'disk', name: name.value, namespace: namespace.value }))
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal :title="title" :icon="icon" width="640px" :closable="!busy" @close="leave">
    <div ref="form" class="space-y-3" @input="touch" @change="touch">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <FormRow v-if="!props.source" v-slot="field" label="Source">
        <select v-bind="field" v-model="source" class="input">
          <option value="blank">Empty disk</option>
          <option value="http">Import from a URL (qcow2, raw, VMDK, VHD/VHDX, ISO; xz/gz)</option>
          <option value="registry">Import from a container registry (container disk)</option>
          <option value="pvc">Clone an existing disk</option>
          <option value="upload">Upload a file from this computer</option>
        </select>
      </FormRow>

      <FormRow v-if="source === 'http'" v-slot="field" label="URL" required :error="errorAt('source')" :hint="selectedFormat ?? 'CDI downloads the file inside the cluster; nothing passes through your browser.'">
        <input v-bind="field" v-model.trim="url" class="input mono" placeholder="https://images.example.com/installer.iso" spellcheck="false" autofocus />
      </FormRow>
      <FormRow v-if="source === 'registry'" v-slot="field" label="Image" required :error="errorAt('source')" hint="A container disk: an image with the disk under /disk.">
        <input v-bind="field" v-model.trim="registry" class="input mono" placeholder="quay.io/containerdisks/fedora:latest" spellcheck="false" />
      </FormRow>
      <FormRow v-if="source === 'pvc'" v-slot="field" label="Disk to clone" required :error="errorAt('source')" hint="Cloning from another namespace needs permission to clone from it.">
        <select v-bind="field" v-model="clone" class="input">
          <option value="">Choose a disk</option>
          <option v-for="p in inv.pvcs.filter((p) => p.status?.phase === 'Bound')" :key="p.metadata.uid" :value="`${p.metadata.namespace}/${p.metadata.name}`">
            {{ p.metadata.namespace }}/{{ p.metadata.name }} ({{ p.status?.capacity?.storage }})
          </option>
        </select>
      </FormRow>
      <FormRow v-if="source === 'upload'" v-slot="field" label="File" required :error="errorAt('source')" :hint="file ? `${bytes(file.size)}${selectedFormat ? ` · ${selectedFormat}` : ''}. It keeps uploading while you work elsewhere in this tab.` : 'ISO, qcow2, raw, VMDK, VHD/VHDX, optionally xz/gz compressed.'">
        <input v-bind="field" type="file" class="input h-auto py-1" accept=".iso,.img,.qcow2,.raw,.vmdk,.vhd,.vhdx,.xz,.gz" @change="pickFile" />
      </FormRow>

      <FormRow v-if="library" group label="Content" required :error="errorAt('imageType')" :data-invalid="errorAt('imageType') ? '' : undefined">
        <div class="flex flex-wrap gap-x-4 gap-y-1 pt-1.5">
          <label class="flex min-h-6 items-center gap-2"><input v-model="imageType" type="radio" :name="`${uid}-type`" value="iso" class="accent-[var(--accent)]" @change="typeTouched = true" /> ISO image (installer, attached as CD/DVD)</label>
          <label class="flex min-h-6 items-center gap-2"><input v-model="imageType" type="radio" :name="`${uid}-type`" value="disk" class="accent-[var(--accent)]" @change="typeTouched = true" /> Disk image (template to clone)</label>
        </div>
      </FormRow>
      <FormRow v-else v-slot="field" label="Image library" :error="errorAt('imageType')" :hint="source === 'upload' ? 'Uploads are always kept in the image library.' : null">
        <select v-bind="field" v-model="imageType" class="input" @change="typeTouched = true">
          <option v-if="source !== 'upload'" value="">Don't add to the library</option>
          <option value="iso">Add as an ISO image</option>
          <option value="disk">Add as a disk template</option>
        </select>
      </FormRow>

      <FormRow v-slot="field" label="Namespace" required :error="namespace ? null : errorAt('namespace')" :hint="library ? 'Images are shared from here; VMs in other namespaces clone them.' : null">
        <NamespaceSelect v-bind="field" v-model="namespace" />
      </FormRow>
      <FormRow v-slot="field" label="Name" required :error="errorAt('name')">
        <input v-bind="field" v-model.trim="name" class="input" spellcheck="false" @input="nameTouched = true" />
      </FormRow>
      <FormRow v-slot="field"
        label="Size (GiB)"
        required
        :error="errorAt('size')"
        :hint="probeHint ?? (compressedOrConverted ? 'Compressed and qcow2/VMDK/VHD images expand: size this for the image\'s virtual disk, not the file.' : source === 'http' || source === 'registry' ? 'Large enough for the image once written out raw.' : null)"
      >
        <input v-bind="field" v-model.number="sizeGib" type="number" min="1" class="input" @input="sizeTouched = true" />
      </FormRow>
      <FormRow v-slot="field" label="Storage">
        <StorageClassSelect v-bind="field" v-model="storageClass" />
      </FormRow>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="leave">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy" @click="submit">
        <Fa :icon="source === 'upload' ? faUpload : source === 'http' ? faCloudArrowDown : faCheck" />
        {{ source === 'upload' ? 'Upload' : source === 'http' ? 'Download' : 'Create' }}
      </button>
    </template>
  </Modal>
</template>
