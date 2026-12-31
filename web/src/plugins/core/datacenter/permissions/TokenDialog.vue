<script setup lang="ts">
/** Mint a ServiceAccount token, shown once: Proxmox's "API token" dialog. */
import { computed, nextTick, ref, useId } from 'vue'
import { faKey, faCopy, faTerminal } from '@fortawesome/free-solid-svg-icons'
import Field from '@/components/ui/Field.vue'
import Modal from '@/components/ui/Modal.vue'
import Notice from '@/components/ui/Notice.vue'
import { gateway, errorMessage } from '@/api/gateway'
import { toast } from '@/services/dialogs'
import { dateTime } from '@/util/format'
import { copyText } from '@/util/clipboard'

const props = defineProps<{ namespace: string; name: string }>()
const emit = defineEmits<{ close: [] }>()

const EXPIRY = [
  { label: '1 hour', seconds: 3600 },
  { label: '8 hours', seconds: 8 * 3600 },
  { label: '1 day', seconds: 86400 },
  { label: '7 days', seconds: 7 * 86400 },
  { label: '30 days', seconds: 30 * 86400 },
  { label: '90 days', seconds: 90 * 86400 },
  { label: '1 year', seconds: 365 * 86400 },
]
const expiration = ref(8 * 3600)
const token = ref<string | null>(null)
const expires = ref<string | null>(null)
const error = ref<string | null>(null)
const busy = ref(false)
const field = ref<HTMLTextAreaElement | null>(null)
const kubectl = useId()

async function create() {
  error.value = null
  busy.value = true
  try {
    const result = await gateway.call<{ token: string; expires: string }>('serviceaccount.token', { namespace: props.namespace, name: props.name, expirationSeconds: expiration.value })
    token.value = result.token
    expires.value = result.expires
    await nextTick()
    field.value!.focus()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}

async function copy() {
  if (await copyText(token.value!)) toast('success', 'Token copied')
  else toast('error', 'Could not copy', 'The browser blocked clipboard access; select the token in the field and copy it manually.')
}

const kubeconfigSnippet = computed(() => `kubectl config set-credentials ${props.name}@${props.namespace} --token=<paste token>\nkubectl config set-context ${props.name}@${props.namespace} --cluster=<cluster> --user=${props.name}@${props.namespace} --namespace=${props.namespace}`)
</script>

<template>
  <!-- The token is shown once: only its own button closes the dialog, not Escape or a click beside it. -->
  <Modal :title="`Token for ${namespace}/${name}`" :icon="faKey" width="620px" :closable="!token && !busy" @close="emit('close')">
    <div class="space-y-3">
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <template v-if="!token">
        <p class="text-fg-muted">
          The token can do whatever the role bindings of {{ name }} allow, until it expires. It cannot be listed or withdrawn by itself: to stop it sooner, delete the ServiceAccount, which stops every token of it.
        </p>
        <Field v-slot="f" label="Expires after">
          <select v-bind="f" v-model.number="expiration" class="input w-48">
            <option v-for="e in EXPIRY" :key="e.seconds" :value="e.seconds">{{ e.label }}</option>
          </select>
        </Field>
      </template>
      <template v-else>
        <Notice kind="warning" title="Copy the token now">It is not stored anywhere and will not be shown again.</Notice>
        <Field v-slot="f" :label="`Token (expires ${dateTime(expires)})`">
          <div class="flex items-start gap-2">
            <textarea v-bind="f" ref="field" readonly class="input mono h-28 resize-none break-all" :value="token" @focus="field!.select()" />
            <button type="button" class="btn" @click="copy"><Fa :icon="faCopy" /> Copy</button>
          </div>
        </Field>
        <div>
          <h3 :id="kubectl" class="label"><Fa :icon="faTerminal" /> Use it with kubectl</h3>
          <pre tabindex="0" role="region" :aria-labelledby="kubectl" class="mono overflow-auto rounded-md border border-line bg-surface-0 p-2 text-xs">{{ kubeconfigSnippet }}</pre>
        </div>
        <p class="text-xs text-fg-muted">The same token signs in to this GUI.</p>
      </template>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">{{ token ? 'Done' : 'Cancel' }}</button>
      <button v-if="!token" type="button" class="btn btn-primary" :disabled="busy" @click="create"><Fa :icon="faKey" /> {{ busy ? 'Creating…' : 'Create token' }}</button>
    </template>
  </Modal>
</template>
