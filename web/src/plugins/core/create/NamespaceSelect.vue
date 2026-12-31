<script setup lang="ts">
/**
 * A namespace picker: the namespaces the user can reach, or "New namespace…"
 * to type one, which is also how to name a namespace the user cannot list.
 * A name that does not exist yet is created by the form on submit
 * (`ensureNamespace`), so this only says that it will be.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { faList } from '@fortawesome/free-solid-svg-icons'
import { useInventory } from '@/plugins/core/inventory'
import { can } from '@/stores/access'
import { isDnsLabel } from '@/util/format'
import { isNewNamespace } from './namespaces'

defineOptions({ inheritAttrs: false })
const model = defineModel<string>({ required: true })
const inv = useInventory()
const known = computed(() => inv.reachableNamespaces)
const mayCreate = computed(() => can({ verb: 'create', resource: 'namespaces' }) !== false)

const NEW = '\u0000new'
// Someone who comes back to a name that cannot be one can go on typing it.
const typing = ref(Boolean(model.value) && !isDnsLabel(model.value))
const input = ref<HTMLInputElement | null>(null)
const select = ref<HTMLSelectElement | null>(null)
/** What was chosen before typing began, to go back to. */
let before = ''
// The current value stays selectable while the list loads, or when it is one
// the user cannot list.
const options = computed(() => (model.value && !known.value.includes(model.value) ? [model.value, ...known.value] : known.value))
const choice = computed({
  get: () => model.value,
  set: async (value: string) => {
    if (value !== NEW) {
      model.value = value
      return
    }
    before = model.value
    model.value = ''
    typing.value = true
    await nextTick()
    input.value!.focus()
  },
})
async function backToList() {
  model.value = before
  typing.value = false
  await nextTick()
  select.value!.focus()
}

const note = useId()
const said = computed(() => {
  if (!model.value) return null
  if (!isDnsLabel(model.value)) return { bad: true, text: 'Lowercase letters, digits and dashes; up to 63 characters.' }
  if (!isNewNamespace(model.value)) return null
  return mayCreate.value ? { bad: false, text: `“${model.value}” does not exist yet; it will be created.` } : { bad: true, text: `“${model.value}” does not exist, and you may not create namespaces.` }
})
</script>

<template>
  <div>
    <div v-if="typing" class="flex gap-2">
      <input
        v-bind="$attrs"
        ref="input"
        v-model.trim="model"
        class="input mono"
        placeholder="new-namespace"
        spellcheck="false"
        :aria-describedby="[$attrs['aria-describedby'], said && note].filter(Boolean).join(' ') || undefined"
        :aria-invalid="said?.bad || $attrs['aria-invalid'] ? true : undefined"
      />
      <button type="button" class="btn" title="Choose an existing namespace" aria-label="Choose an existing namespace" @click="backToList">
        <Fa :icon="faList" />
      </button>
    </div>
    <select
      v-else
      v-bind="$attrs"
      ref="select"
      v-model="choice"
      class="input"
      :aria-describedby="[$attrs['aria-describedby'], said && note].filter(Boolean).join(' ') || undefined"
      :aria-invalid="said?.bad || $attrs['aria-invalid'] ? true : undefined"
    >
      <option v-if="!model" value="" disabled>{{ options.length ? 'Choose a namespace' : 'no namespaces' }}</option>
      <option v-for="ns in options" :key="ns" :value="ns">{{ ns }}</option>
      <option :value="NEW">New namespace…</option>
    </select>
    <p v-if="said" :id="note" class="mt-1 text-xs" :class="said.bad ? 'text-bad' : 'text-fg-subtle'">{{ said.text }}</p>
  </div>
</template>
