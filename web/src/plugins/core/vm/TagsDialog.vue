<script setup lang="ts">
/** Tags: labels under the GUI's own prefix, so they never collide with anyone else's. */
import { computed, ref, useId } from 'vue'
import { faTags, faXmark } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { useInventory } from '@/plugins/core/inventory'
import { TAG_PREFIX, tags as tagsOf } from '@/util/kubevirt'
import { useSaving } from './saving'
import { updateVm } from './update'

const props = defineProps<{ ctx: ObjectContext }>()
const emit = defineEmits<{ close: [result?: boolean] }>()
const inv = useInventory()
const listId = useId()

// What was done here, not the tags that came out of it: a tag somebody else
// adds or removes meanwhile is theirs to decide.
const added = ref<string[]>([])
const removed = ref<string[]>([])
const tags = computed(() => [...new Set([...tagsOf(props.ctx.object), ...added.value])].filter((t) => !removed.value.includes(t)))

const field = ref<HTMLElement | null>(null)
const input = ref('')
const { busy, error, saving } = useSaving()

const TAG = /^[A-Za-z0-9]([-A-Za-z0-9_.]{0,61}[A-Za-z0-9])?$/
const known = computed(() => [...new Set(inv.vms.flatMap((vm) => tagsOf(vm)))].filter((t) => !tags.value.includes(t)).sort())
const typed = computed(() => input.value.trim())
const problem = computed(() => (typed.value && !TAG.test(typed.value) ? 'Letters, digits, dashes, dots and underscores; at most 63 characters' : null))

function add(tag: string) {
  if (!tag || problem.value) return
  removed.value = removed.value.filter((t) => t !== tag)
  added.value.push(tag)
  input.value = ''
}

function remove(tag: string) {
  added.value = added.value.filter((t) => t !== tag)
  removed.value.push(tag)
  // The button that had the focus is gone.
  field.value!.querySelector('input')!.focus()
}

async function save() {
  if (problem.value) return
  add(typed.value)
  const labels = Object.fromEntries([...added.value.map((t) => [t, ''] as const), ...removed.value.map((t) => [t, null] as const)].map(([t, value]) => [`${TAG_PREFIX}${t}`, value]))
  if (await saving(() => updateVm(props.ctx, () => ({ metadata: { labels } })))) emit('close', true)
}
</script>

<template>
  <Modal title="Tags" :icon="faTags" width="480px" :closable="!busy" @close="emit('close')">
    <div class="space-y-3">
      <div class="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface-0 p-2">
        <span v-if="!tags.length" class="text-fg-subtle">No tags</span>
        <span v-for="t in tags" :key="t" class="chip max-w-full bg-accent-soft text-accent">
          <span class="truncate" :title="t">{{ t }}</span>
          <button type="button" class="hover:text-fg" :aria-label="`Remove ${t}`" @click="remove(t)"><Fa :icon="faXmark" /></button>
        </span>
      </div>
      <div ref="field">
        <Field v-slot="bind" label="Add a tag" :error="problem" hint="Press Enter to add. Tags group VMs in the Tag View.">
          <input v-bind="bind" v-model="input" class="input" placeholder="production" :list="listId" autocomplete="off" spellcheck="false" @keydown.enter.prevent="add(typed)" />
        </Field>
        <datalist :id="listId">
          <option v-for="t in known" :key="t" :value="t" />
        </datalist>
      </div>
      <div v-if="known.length" class="flex flex-wrap items-center gap-1">
        <span class="text-xs text-fg-muted">In use elsewhere:</span>
        <button v-for="t in known.slice(0, 20)" :key="t" type="button" class="chip max-w-full hover:bg-accent-soft hover:text-accent" @click="add(t)"><span class="truncate" :title="t">{{ t }}</span></button>
      </div>
      <Notice v-if="error" kind="error" role="alert">{{ error }}</Notice>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button type="button" class="btn btn-primary" :disabled="busy || !!problem" @click="save">{{ busy ? 'Saving…' : 'Save' }}</button>
    </template>
  </Modal>
</template>
