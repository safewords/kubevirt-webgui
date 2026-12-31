<script setup lang="ts">
import { computed } from 'vue'
import { faFileCode } from '@fortawesome/free-solid-svg-icons'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import ResourceYaml from '@/components/common/ResourceYaml.vue'
import type { KObject } from '@/api/types'
import { useWatch } from '@/stores/watch'

const props = defineProps<{ policy: KObject }>()
const emit = defineEmits<{ close: [] }>()

// The policy as it is now: saving it, or someone else's change, gives it a new version to edit from.
const NETWORK_POLICIES = { apiVersion: 'networking.k8s.io/v1', resource: 'networkpolicies', namespace: props.policy.metadata.namespace }
const policies = useWatch(NETWORK_POLICIES)
const live = computed(() => policies.items.value.find((p) => p.metadata.uid === props.policy.metadata.uid))
const deleted = computed(() => policies.synced.value && !policies.error.value && !live.value)
</script>

<template>
  <Modal :title="`NetworkPolicy ${policy.metadata.name}`" :icon="faFileCode" large @close="emit('close')">
    <div class="flex h-full flex-col gap-2 p-3">
      <Notice v-if="deleted" kind="warning">This policy has been deleted. What follows is how it last was.</Notice>
      <div class="min-h-0 flex-1"><ResourceYaml :object="live ?? policy" :resource-ref="NETWORK_POLICIES" :readonly="deleted" /></div>
    </div>
  </Modal>
</template>
