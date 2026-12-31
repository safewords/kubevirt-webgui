<script setup lang="ts">
/** Something could not be loaded: what, why as the server put it, and a way to try again. */
import { computed, onBeforeUnmount, ref } from 'vue'
import { faRotateRight } from '@fortawesome/free-solid-svg-icons'
import Notice from './Notice.vue'
import { passFocusOn } from '@/util/focus'

const props = defineProps<{
  /** What did not load, to finish "Could not load …": "the nodes". */
  what: string
  error: { message: string; status?: number } | string
}>()
const emit = defineEmits<{ retry: [] }>()

// "Try again" goes away with the error, and it has the focus.
const root = ref<InstanceType<typeof Notice> | null>(null)
onBeforeUnmount(() => passFocusOn(root.value!.$el))

const details = computed(() => (typeof props.error === 'string' ? props.error : props.error.message))
const forbidden = computed(() => typeof props.error !== 'string' && props.error.status === 403)
</script>

<template>
  <Notice ref="root" kind="error" :title="forbidden ? `You may not see ${what}` : `Could not load ${what}`">
    <p>{{ forbidden ? 'Your account lacks the permission. Someone who manages the cluster can grant it.' : 'The server did not give an answer this page can use.' }}</p>
    <p class="mt-1 text-xs break-words">{{ details }}</p>
    <button type="button" class="btn btn-sm mt-2" @click="emit('retry')"><Fa :icon="faRotateRight" /> Try again</button>
  </Notice>
</template>
