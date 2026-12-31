<script setup lang="ts">
/** Why a list is not there: the user may not see it, or it failed and can be tried again. Nothing when all is well. */
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import type { Collection } from './helpers'

defineProps<{
  /** To finish "Could not load …": "the storage classes". */
  what: string
  from: Collection
}>()
</script>

<template>
  <Notice v-if="from.denied.value" kind="info" :title="`You may not see ${what}`">Your account lacks the permission to list them. Someone who manages the cluster can grant it.</Notice>
  <LoadError v-else-if="from.error.value" :what="what" :error="from.error.value" @retry="from.retry()" />
</template>
