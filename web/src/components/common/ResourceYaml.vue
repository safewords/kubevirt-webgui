<script setup lang="ts">
/** View and edit any object as YAML, with a server-side dry run before saving. */
import { computed, nextTick, ref, watch } from 'vue'
import { dump, load } from 'js-yaml'
import { faFloppyDisk, faRotateLeft, faPenToSquare, faCheck, faCopy } from '@fortawesome/free-solid-svg-icons'
import YamlEditor from './YamlEditor.vue'
import Notice from '@/components/ui/Notice.vue'
import { k8s, refFor, type Ref } from '@/api/k8s'
import type { KObject } from '@/api/types'
import { errorMessage } from '@/api/gateway'
import { can } from '@/stores/access'
import { toast } from '@/services/dialogs'
import { copyText } from '@/util/clipboard'

const props = defineProps<{ object: KObject | null; resourceRef?: Ref | null; readonly?: boolean }>()

const editing = ref(false)
const text = ref(render(props.object))
const error = ref<{ title: string; text: string } | null>(null)
const busy = ref(false)
const validated = ref(false)

function render(object: KObject | null) {
  if (!object) return ''
  const copy = JSON.parse(JSON.stringify(object))
  delete copy.metadata?.managedFields
  return dump(copy, { lineWidth: 140, noRefs: true, sortKeys: false })
}

/** Objects from a list come without their kind. */
const nameOf = (object: KObject) => `${object.kind ?? 'Object'} ${object.metadata.name}`
const isSame = (a: KObject, b: KObject) => nameOf(a) === nameOf(b) && a.metadata.namespace === b.metadata.namespace

watch(
  () => props.object,
  (object, before) => {
    // An edit in progress is kept, unless nothing was typed yet or it was of another object.
    const untouched = text.value === render(before)
    if (before && object && !isSame(before, object)) reset()
    else if (!editing.value || untouched) text.value = render(object)
  },
)

// What the server accepted is what was there then, not what was typed since.
watch(text, () => (validated.value = false))

const target = computed(() => props.object && (props.resourceRef ?? refFor(props.object)))
const mayEdit = computed(() => {
  if (!target.value) return true
  const { apiVersion, resource, namespace } = target.value
  const group = apiVersion.includes('/') ? apiVersion.split('/')[0] : ''
  // Not known yet is not no.
  return can({ verb: 'update', group, resource, namespace: namespace ?? props.object!.metadata.namespace }) !== false
})
const deleted = computed(() => editing.value && !props.object)
const stale = computed(() => {
  if (!editing.value || !props.object || render(props.object) === text.value) return false
  // Half-typed YAML does not parse; that is not a conflict, and a computed must not throw.
  try {
    return (load(text.value) as any)?.metadata?.resourceVersion !== props.object.metadata.resourceVersion
  } catch {
    return false
  }
})

function parse(): KObject {
  let parsed: KObject
  try {
    parsed = load(text.value) as KObject
  } catch (e) {
    throw new Error(`This is not valid YAML. ${errorMessage(e)}`)
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.metadata?.name) throw new Error('The document needs metadata.name.')
  if (parsed.metadata.name !== props.object!.metadata.name) throw new Error(`The name of an object cannot be changed. This is ${nameOf(props.object!)}.`)
  return parsed
}

const editor = ref<InstanceType<typeof YamlEditor> | null>(null)
const editButton = ref<HTMLButtonElement | null>(null)
function edit() {
  editing.value = true
  void nextTick(() => editor.value!.focus())
}
/** The buttons of the editor are gone, and with them the focus. */
function done() {
  editing.value = false
  void nextTick(() => editButton.value?.focus())
}

async function validate() {
  error.value = null
  busy.value = true
  try {
    const body = parse()
    await k8s.replace({ ...target.value!, name: body.metadata.name }, body, { dryRun: true })
    validated.value = true
  } catch (e) {
    error.value = { title: 'Not accepted', text: errorMessage(e) }
  } finally {
    busy.value = false
  }
}

async function save() {
  error.value = null
  busy.value = true
  try {
    const body = parse()
    const saved = await k8s.replace({ ...target.value!, name: body.metadata.name }, body)
    toast('success', 'Saved', `${nameOf(saved)} updated`)
    done()
    // The watch may have been faster than this answer. If not, it is still at the version edited.
    text.value = render(props.object?.metadata.resourceVersion === body.metadata.resourceVersion ? saved : props.object)
  } catch (e) {
    error.value = { title: 'Not saved', text: errorMessage(e) }
  } finally {
    busy.value = false
  }
}

function reset() {
  editing.value = false
  error.value = null
  text.value = render(props.object)
}

function discard() {
  reset()
  done()
}

async function copy() {
  if (await copyText(text.value)) toast('success', 'Copied to clipboard')
  else toast('error', 'Could not copy', 'The browser did not allow it. Select the text and copy it with the keyboard.')
}
</script>

<template>
  <div class="flex h-full min-h-[420px] flex-col gap-2">
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="!editing">
        <button v-if="!readonly && target" ref="editButton" class="btn" :disabled="!mayEdit" @click="edit"><Fa :icon="faPenToSquare" /> Edit</button>
        <span v-if="!readonly && !mayEdit" class="text-xs text-fg-muted">You do not have permission to change this.</span>
      </template>
      <template v-else>
        <button class="btn" :disabled="busy || deleted" @click="validate"><Fa :icon="faCheck" /> Validate (dry run)</button>
        <button class="btn btn-primary" :disabled="busy || deleted" @click="save"><Fa :icon="faFloppyDisk" /> Save</button>
        <button class="btn" :disabled="busy" @click="discard"><Fa :icon="faRotateLeft" /> Discard</button>
        <span v-if="validated" class="text-ok"><Fa :icon="faCheck" /> The API server accepts this</span>
      </template>
      <button v-if="text" class="btn btn-ghost ml-auto" @click="copy"><Fa :icon="faCopy" /> Copy</button>
    </div>
    <Notice v-if="deleted" kind="warning">This object was deleted while you were editing, so there is nothing left to save to. Copy your text if you still need it.</Notice>
    <Notice v-if="stale" kind="warning">The object changed on the server while you were editing. Saving will be refused. Copy your changes, then discard them to load the new version.</Notice>
    <Notice v-if="error" kind="error" :title="error.title"><div class="whitespace-pre-wrap" :class="{ mono: error.text.includes('\n') }">{{ error.text }}</div></Notice>
    <Notice v-if="!object && !editing" kind="empty">There is no object to show.</Notice>
    <div v-else class="min-h-0 flex-1">
      <YamlEditor ref="editor" v-model="text" :label="`${object ? nameOf(object) : 'The deleted object'} as YAML`" :readonly="!editing || busy" />
    </div>
  </div>
</template>
