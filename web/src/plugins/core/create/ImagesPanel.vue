<script setup lang="ts">
/**
 * Datacenter → Images: Proxmox's "ISO Images" and templates, stored the
 * Kubernetes way — each image is a DataVolume (a PVC CDI filled), labelled
 * for the library, that new VMs clone from.
 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { faCompactDisc, faHardDrive, faCloudArrowDown, faUpload, faTrash, faDesktop, faXmark, faBoxArchive, faFolderPlus } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import type { KObject } from '@/api/types'
import { k8s } from '@/api/k8s'
import { confirm, openDialog, run } from '@/services/dialogs'
import { useCluster } from '@/stores/cluster'
import { can } from '@/stores/access'
import { useInventory } from '@/plugins/core/inventory'
import DataTable, { type Column } from '@/components/ui/DataTable.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ProgressBar from '@/components/ui/ProgressBar.vue'
import { age, bytes, duration, isDnsLabel } from '@/util/format'
import { condition } from '@/util/kubevirt'
import { routeTo } from '@/util/nav'
import { IMAGE_FILE_ANNOTATION, IMAGE_SOURCE_ANNOTATION, IMAGE_TYPE_LABEL, dataSourceGib, imageGib, imageNamespace, progressOf, useCdi, useDataSources, useImages } from './helpers'
import { cancelUpload, dismissUpload, inTransit, uploads, type UploadJob } from './uploads'
import CreateDiskDialog from './CreateDiskDialog.vue'
import CreateVmWizard from './CreateVmWizard.vue'

defineProps<{ ctx: ObjectContext }>()
const router = useRouter()
const cluster = useCluster()
const inv = useInventory()
const { images, synced, error, retry } = useImages()
const golden = useDataSources()
const dataSources = golden.sources
const crons = useCdi('dataimportcrons')

const validNamespace = computed(() => isDnsLabel(imageNamespace.value))
const namespaceExists = computed(() => !cluster.canListNamespaces || cluster.namespaceNames.includes(imageNamespace.value))
/** `undefined` while the server is still being asked. */
const mayCreateNamespace = computed(() => can({ verb: 'create', resource: 'namespaces' }))

function sourceOf(dv: KObject): string {
  const s = dv.spec?.source ?? {}
  if (s.http?.url) return s.http.url
  if (s.registry?.url) return s.registry.url
  if (s.upload) return `upload${dv.metadata.annotations?.[IMAGE_FILE_ANNOTATION] ? `: ${dv.metadata.annotations[IMAGE_FILE_ANNOTATION]}` : ''}`
  if (s.pvc) return `clone of ${s.pvc.namespace}/${s.pvc.name}`
  if (dv.spec?.sourceRef) return `DataSource ${dv.spec.sourceRef.namespace ?? dv.metadata.namespace}/${dv.spec.sourceRef.name}`
  return dv.metadata.annotations?.[IMAGE_SOURCE_ANNOTATION] ?? '—'
}

const isIso = (dv: KObject) => dv.metadata.labels![IMAGE_TYPE_LABEL] === 'iso'
const agoOf = (timestamp: unknown) => (timestamp ? `${age(timestamp as string)} ago` : '—')

const columns: Column<KObject>[] = [
  { key: 'name', label: 'Name', value: (d) => d.metadata.name },
  { key: 'type', label: 'Content', width: '90px', value: (d) => (isIso(d) ? 'ISO' : 'Disk') },
  { key: 'namespace', label: 'Namespace', value: (d) => d.metadata.namespace },
  { key: 'size', label: 'Size', align: 'right', value: (d) => imageGib(d) },
  { key: 'status', label: 'Status', width: '220px', value: (d) => d.status?.phase ?? 'Pending' },
  { key: 'source', label: 'Source', value: sourceOf, class: 'max-w-[320px] truncate' },
  { key: 'class', label: 'Storage', value: (d) => d.spec?.storage?.storageClassName ?? d.spec?.pvc?.storageClassName ?? 'default' },
  { key: 'age', label: 'Age', value: (d) => d.metadata.creationTimestamp },
  { key: 'actions', label: '', sortable: false, value: () => '' },
]

const cronColumns: Column<KObject>[] = [
  { key: 'name', label: 'Golden image', value: (c) => `${c.metadata.namespace}/${c.spec?.managedDataSource ?? c.metadata.name}` },
  { key: 'source', label: 'Source', value: (c) => c.spec?.template?.spec?.source?.registry?.url ?? c.spec?.template?.spec?.source?.http?.url ?? '—', class: 'max-w-[360px] truncate' },
  { key: 'schedule', label: 'Schedule', value: (c) => c.spec?.schedule },
  { key: 'keep', label: 'Keep', align: 'right', value: (c) => c.spec?.importsToKeep ?? 3 },
  { key: 'last', label: 'Last import', value: (c) => c.status?.lastImportTimestamp },
  { key: 'up', label: 'Up to date', value: (c) => condition(c, 'UpToDate')?.status ?? '—' },
]

const sourceColumns: Column<KObject>[] = [
  { key: 'name', label: 'DataSource', value: (d) => `${d.metadata.namespace}/${d.metadata.name}` },
  { key: 'points', label: 'Points to', value: (d) => (d.spec?.source?.pvc ? `PVC ${d.spec.source.pvc.namespace}/${d.spec.source.pvc.name}` : d.spec?.source?.snapshot ? `snapshot ${d.spec.source.snapshot.namespace}/${d.spec.source.snapshot.name}` : '—') },
  { key: 'ready', label: 'Ready', value: (d) => condition(d, 'Ready')?.status ?? '—' },
  { key: 'actions', label: '', sortable: false, value: () => '' },
]

function download() {
  openDialog(CreateDiskDialog, { source: 'http', imageType: null, namespace: imageNamespace.value })
}
function upload() {
  openDialog(CreateDiskDialog, { source: 'upload', imageType: null, namespace: imageNamespace.value })
}

const creating = ref(false)
async function createNamespace() {
  creating.value = true
  const name = imageNamespace.value
  const made = await run(`Create namespace ${name}`, () => k8s.create({ apiVersion: 'v1', resource: 'namespaces' }, { apiVersion: 'v1', kind: 'Namespace', metadata: { name, labels: { 'kubevirt-webgui/purpose': 'images' } } }))
  // The list is read again every minute anyway.
  if (made) await cluster.reloadNamespaces().catch(() => {})
  creating.value = false
}

function vmFrom(dv: KObject) {
  const ref = { namespace: dv.metadata.namespace!, name: dv.metadata.name, sizeGib: imageGib(dv) }
  openDialog(CreateVmWizard, { preset: isIso(dv) ? { source: 'iso', iso: ref } : { source: 'clone', clone: { kind: 'pvc', ...ref } } })
}

function vmFromDataSource(ds: KObject) {
  openDialog(CreateVmWizard, { preset: { source: 'clone', clone: { kind: 'datasource', namespace: ds.metadata.namespace!, name: ds.metadata.name, sizeGib: dataSourceGib(ds) } } })
}

async function remove(dv: KObject) {
  const { name, namespace } = dv.metadata
  const users = inv.vms.filter((vm) => (vm.spec?.dataVolumeTemplates ?? []).some((t: any) => t.spec?.source?.pvc?.name === name && t.spec.source.pvc.namespace === namespace))
  const ok = await confirm({
    title: `Remove image ${name}`,
    message: `Delete ${namespace}/${name} and its data?${users.length ? `\n\nVMs created from it keep their own copies: ${users.map((u) => u.metadata.name).join(', ')}.` : ''}`,
    confirmText: 'Remove',
    danger: true,
    typeToConfirm: name,
  })
  if (!ok) return
  await run(`Remove image ${name}`, async () => {
    await k8s.delete({ apiVersion: dv.apiVersion!, resource: 'datavolumes', namespace, name })
    try {
      await k8s.delete({ apiVersion: 'v1', resource: 'persistentvolumeclaims', namespace, name })
    } catch (e: any) {
      // Deleting the DataVolume usually took the claim with it.
      if (e?.status !== 404) throw e
    }
  })
}

function openDisk(dv: KObject) {
  router.push(routeTo({ kind: 'disk', name: dv.metadata.name, namespace: dv.metadata.namespace }))
}

function statusOf(job: UploadJob): string {
  switch (job.status) {
    case 'starting':
      return 'Starting…'
    case 'preparing':
      return 'Waiting for CDI to prepare the disk…'
    case 'uploading':
      return 'Uploading. Keep this tab open until it has finished.'
    case 'processing':
      return 'Received; CDI is writing the image…'
    case 'done':
      return 'Done'
    case 'cancelled':
      return `Cancelled. If the disk ${job.namespace}/${job.name} is still listed below, it can be removed.`
    case 'error':
      return job.error!
  }
}
</script>

<template>
  <div class="space-y-4 p-3">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-primary" @click="download"><Fa :icon="faCloudArrowDown" /> Download from URL</button>
      <button type="button" class="btn" @click="upload"><Fa :icon="faUpload" /> Upload</button>
      <div class="flex flex-wrap items-center gap-2 sm:ml-auto">
        <label class="text-fg-muted" for="kve-image-ns">Library namespace</label>
        <input id="kve-image-ns" v-model.trim="imageNamespace" class="input w-48" list="kve-image-ns-list" spellcheck="false" :aria-invalid="validNamespace ? undefined : true" aria-describedby="kve-image-ns-note" />
        <datalist id="kve-image-ns-list"><option v-for="ns in inv.reachableNamespaces" :key="ns" :value="ns" /></datalist>
        <button v-if="validNamespace && !namespaceExists && mayCreateNamespace" type="button" class="btn" :disabled="creating" @click="createNamespace"><Fa :icon="faFolderPlus" /> Create it</button>
      </div>
    </div>

    <div id="kve-image-ns-note">
      <Notice v-if="!validNamespace" kind="error">A namespace is lowercase letters, digits and dashes, up to 63 characters.</Notice>
      <Notice v-else-if="!namespaceExists" kind="warning">
        The namespace “{{ imageNamespace }}” does not exist yet.
        {{ mayCreateNamespace ? 'Create it to start the library.' : mayCreateNamespace === false ? 'Ask an administrator to create it, or pick one you can write to.' : '' }}
      </Notice>
    </div>

    <section v-if="uploads.jobs.length" class="card" aria-labelledby="kve-uploads">
      <h2 id="kve-uploads" class="card-header"><Fa :icon="faUpload" class="text-fg-muted" /> Uploads from this browser</h2>
      <div class="divide-y divide-line">
        <div v-for="job in uploads.jobs" :key="job.id" class="flex items-center gap-3 px-3 py-2">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-baseline gap-x-2">
              <span class="max-w-full truncate font-medium" :title="job.fileName">{{ job.fileName }}</span>
              <span class="text-xs text-fg-subtle">→ {{ job.namespace }}/{{ job.name }}</span>
              <span class="ml-auto text-xs tabular-nums text-fg-muted">
                {{ bytes(job.sent) }} / {{ bytes(job.total) }}
                <template v-if="job.status === 'uploading' && job.rate > 0"> · {{ bytes(job.rate) }}/s · {{ duration(((job.total - job.sent) / job.rate) * 1000) }} left</template>
              </span>
            </div>
            <ProgressBar v-if="inTransit(job) || job.status === 'processing'" class="mt-1" :aria-label="`Upload of ${job.fileName}`" :value="job.status === 'uploading' ? job.sent / job.total : null" />
            <div class="mt-0.5 text-xs break-words" role="status" :class="job.status === 'error' ? 'text-bad' : 'text-fg-subtle'">
              {{ statusOf(job) }}
            </div>
          </div>
          <button v-if="inTransit(job)" type="button" class="btn btn-sm btn-danger" :aria-label="`Cancel the upload of ${job.fileName}`" @click="cancelUpload(job)"><Fa :icon="faXmark" /> Cancel</button>
          <button v-else-if="job.status !== 'processing'" type="button" class="btn btn-sm btn-ghost" title="Dismiss" :aria-label="`Dismiss ${job.fileName}`" @click="dismissUpload(job)"><Fa :icon="faXmark" /></button>
        </div>
      </div>
    </section>

    <section>
      <h2 class="panel-title mb-2 flex items-center gap-2"><Fa :icon="faCompactDisc" class="text-fg-muted" /> ISO images and disk templates</h2>
      <LoadError v-if="error" what="the images" :error="error" @retry="retry" />
      <DataTable
        v-else
        label="Images"
        :columns="columns"
        :rows="images"
        :row-key="(d) => d.metadata.uid"
        :loading="!synced"
        filterable
        empty-text="No images yet. Download one from a URL or upload one."
        :default-sort="{ key: 'name', dir: 'asc' }"
        @activate="openDisk"
      >
        <template #cell-type="{ row }">
          <span class="chip" :class="isIso(row) ? 'bg-info/15 text-info' : 'bg-accent-soft text-accent'">
            <Fa :icon="isIso(row) ? faCompactDisc : faHardDrive" />
            {{ isIso(row) ? 'ISO' : 'Disk' }}
          </span>
        </template>
        <template #cell-size="{ value }">{{ value ? `${value} GiB` : '—' }}</template>
        <template #cell-status="{ row }">
          <div class="flex items-center gap-2">
            <span :class="row.status?.phase === 'Succeeded' ? 'text-ok' : row.status?.phase === 'Failed' ? 'text-bad' : 'text-info'">{{ row.status?.phase ?? 'Pending' }}</span>
            <template v-if="row.status?.phase !== 'Succeeded' && progressOf(row) !== null">
              <ProgressBar class="w-20" :aria-label="`Import of ${row.metadata.name}`" :value="progressOf(row)" />
              <span class="text-xs tabular-nums text-fg-muted">{{ row.status.progress }}</span>
            </template>
          </div>
        </template>
        <template #cell-source="{ value }"><span class="mono" :title="String(value)">{{ value }}</span></template>
        <template #cell-age="{ value }">{{ agoOf(value) }}</template>
        <template #cell-actions="{ row }">
          <span class="flex justify-end gap-1">
            <button type="button" class="btn btn-sm" :disabled="row.status?.phase !== 'Succeeded'" title="Create a VM from this image" :aria-label="`Create VM from ${row.metadata.name}`" @click.stop="vmFrom(row)"><Fa :icon="faDesktop" /> Create VM</button>
            <button type="button" class="btn btn-sm btn-ghost text-bad" title="Remove" :aria-label="`Remove ${row.metadata.name}`" @click.stop="remove(row)"><Fa :icon="faTrash" /></button>
          </span>
        </template>
      </DataTable>
    </section>

    <section v-if="dataSources.length || crons.items.value.length || golden.error.value">
      <h2 class="panel-title mb-2 flex items-center gap-2"><Fa :icon="faBoxArchive" class="text-fg-muted" /> Golden images</h2>
      <p class="mb-2 text-fg-muted">CDI DataSources, some kept current by DataImportCrons that re-import on a schedule.</p>
      <LoadError v-if="golden.error.value" what="the golden images" :error="golden.error.value" @retry="golden.retry" />
      <DataTable v-else label="Golden images" :columns="sourceColumns" :rows="dataSources" :row-key="(d) => d.metadata.uid" empty-text="No DataSources">
        <template #cell-ready="{ value }"><span :class="value === 'True' ? 'text-ok' : 'text-warn'">{{ value }}</span></template>
        <template #cell-actions="{ row }">
          <span class="flex justify-end"><button type="button" class="btn btn-sm" :disabled="condition(row, 'Ready')?.status === 'False'" :aria-label="`Create VM from ${row.metadata.name}`" @click.stop="vmFromDataSource(row)"><Fa :icon="faDesktop" /> Create VM</button></span>
        </template>
      </DataTable>
      <div v-if="crons.items.value.length" class="mt-3">
        <DataTable label="Scheduled imports" :columns="cronColumns" :rows="crons.items.value" :row-key="(c) => c.metadata.uid">
          <template #cell-last="{ value }">{{ agoOf(value) }}</template>
        </DataTable>
      </div>
    </section>

    <Notice kind="info" title="How images are stored">
      Each image is a DataVolume: CDI creates a PersistentVolumeClaim and fills it by downloading inside the cluster, converting qcow2, VMDK and VHD(X) to raw, or
      receiving an upload over this GUI's WebSocket. A VM installed from an ISO gets its own clone of it (cheap copy-on-write on Ceph RBD), so images can be shared
      across namespaces and removed without affecting VMs made from them.
    </Notice>
  </div>
</template>
