<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { faKey, faRightToBracket, faServer, faCircleInfo, faEye, faEyeSlash, faFileImport } from '@fortawesome/free-solid-svg-icons'
import { load } from 'js-yaml'
import { useSession } from '@/stores/session'
import { errorMessage } from '@/api/gateway'
import Field from '@/components/ui/Field.vue'
import Notice from '@/components/ui/Notice.vue'
import { insideApp, usePageTitle } from '@/services/page'

const session = useSession()
const router = useRouter()
const route = useRoute()

const methods = computed(() => session.hello?.auth.methods ?? ['token'])
const chosen = ref<'token' | 'server' | null>(null)
// Open access signs in as the server by itself; this screen only shows if that failed.
const realm = computed({
  get: () => chosen.value ?? (session.hello?.auth.open ? 'server' : 'token'),
  set: (value) => (chosen.value = value),
})
const token = ref('')
const missing = ref(false)
const show = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const tokenId = useId()
const field = ref<HTMLTextAreaElement | null>(null)
usePageTitle(() => ['Sign in'])

// Signed in here, or by a slow socket that resumed a stored session after this
// screen appeared.
watch(
  () => session.status,
  (status) => {
    if (status === 'authenticated') router.replace(insideApp(route.query.next))
  },
)

/** Token-based users found in a kubeconfig the person picked. Read in the
 * browser only; nothing but the chosen token is sent, and only on sign-in. */
const kubeconfigUsers = ref<Array<{ context: string; user: string; token: string }>>([])
const fileInput = ref<HTMLInputElement | null>(null)

const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
async function readKubeconfig() {
  error.value = null
  const input = fileInput.value!
  const file = input.files?.[0]
  if (!file) return
  try {
    const config = load(await file.text()) as any
    const users = new Map<string, string>(list(config?.users).filter((u) => u?.user?.token).map((u) => [u.name, String(u.user.token)]))
    kubeconfigUsers.value = list(config?.contexts)
      .filter((c) => users.has(c?.context?.user))
      .map((c) => ({ context: c.name, user: c.context.user, token: users.get(c.context.user)! }))
    const current = kubeconfigUsers.value.find((u) => u.context === config['current-context']) ?? kubeconfigUsers.value[0]
    if (current) token.value = current.token
    else error.value = 'That kubeconfig has no token-based users. Client certificates and exec plugins cannot be used here; create a token with kubectl create token.'
  } catch (e) {
    error.value = `Could not read the kubeconfig: ${errorMessage(e)}`
  } finally {
    // So that the same file can be picked again.
    input.value = ''
  }
}

async function submit() {
  if (busy.value) return
  error.value = null
  missing.value = realm.value === 'token' && !token.value.trim()
  if (missing.value) return field.value!.focus()
  busy.value = true
  try {
    if (realm.value === 'server') await session.loginAsServer()
    else await session.login(token.value.trim())
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="flex min-h-full items-center justify-center bg-surface-0 p-4">
    <div class="w-full max-w-[460px]">
      <div class="mb-5 flex items-center justify-center gap-3">
        <img src="@/assets/logo.svg" class="size-10" alt="" />
        <div class="min-w-0">
          <div class="text-lg font-semibold break-words">{{ session.hello?.server.product ?? 'kubevirt-webgui' }}</div>
          <div class="text-xs break-words text-fg-muted">{{ session.hello?.server.cluster ?? 'connecting…' }}</div>
        </div>
      </div>
      <form class="card overflow-hidden" novalidate @submit.prevent="submit">
        <h1 class="card-header"><Fa :icon="faRightToBracket" class="text-accent" /> Sign in with your cluster credentials</h1>
        <div class="space-y-3 p-4">
          <div role="alert">
            <Notice v-if="error ?? session.lastError" kind="error">{{ error ?? session.lastError }}</Notice>
            <Notice v-else-if="'expired' in route.query" kind="info">Your session has expired. Please sign in again.</Notice>
          </div>
          <Field v-slot="realmField" label="Realm">
            <select v-bind="realmField" v-model="realm" class="input">
              <option value="token">Kubernetes token (ServiceAccount or OIDC)</option>
              <option v-if="methods.includes('server') || realm === 'server'" value="server">Server identity (local kubeconfig)</option>
            </select>
          </Field>
          <div v-if="realm === 'token'">
            <div class="mb-1 flex items-center justify-between">
              <label class="label mb-0" :for="tokenId">Bearer token</label>
              <button type="button" class="btn btn-ghost btn-sm" title="Pick a token from a kubeconfig file. It is read in this browser only." @click="fileInput?.click()">
                <Fa :icon="faFileImport" /> From kubeconfig
              </button>
              <input ref="fileInput" type="file" class="hidden" aria-label="Kubeconfig file" @change="readKubeconfig" />
            </div>
            <select v-if="kubeconfigUsers.length > 1" v-model="token" class="input mb-2" aria-label="Context of the kubeconfig">
              <option v-for="u in kubeconfigUsers" :key="u.context" :value="u.token">context {{ u.context }} (user {{ u.user }})</option>
            </select>
            <div class="relative">
              <textarea
                :id="tokenId"
                ref="field"
                v-model="token"
                class="input mono h-24 resize-none pr-8"
                :class="show ? '' : '[-webkit-text-security:disc]'"
                placeholder="eyJhbGciOi…"
                autocomplete="off"
                spellcheck="false"
                autofocus
                :aria-invalid="missing || undefined"
                :aria-describedby="`${tokenId}-note`"
                @input="missing = false"
                @keydown.enter.exact.prevent="submit"
              />
              <button type="button" class="absolute top-1 right-1 flex size-6 items-center justify-center text-fg-subtle hover:text-fg" :title="show ? 'Hide' : 'Show'" :aria-label="show ? 'Hide the token' : 'Show the token'" @click="show = !show">
                <Fa :icon="show ? faEyeSlash : faEye" />
              </button>
            </div>
            <div :id="`${tokenId}-note`">
              <p v-if="missing" class="mt-1 text-xs text-bad">Paste a token first, or take one from a kubeconfig.</p>
              <p class="mt-2 flex gap-1.5 text-xs text-fg-muted">
                <Fa :icon="faCircleInfo" class="mt-0.5" />
                <span class="min-w-0">
                  Your token goes only to this server, which calls the Kubernetes API as you. RBAC decides what you can do. Create one with
                  <code class="mono rounded bg-surface-3 px-1">kubectl create token &lt;serviceaccount&gt; -n &lt;namespace&gt; --duration=8h</code>
                </span>
              </p>
            </div>
          </div>
          <Notice v-else kind="warning" title="Single-user mode">
            You will act as the identity in the server's kubeconfig. Only use this on your own machine.
          </Notice>
        </div>
        <div class="flex justify-end gap-2 border-t border-line bg-surface-2 px-4 py-2.5">
          <button type="submit" class="btn btn-primary" :aria-disabled="busy" :class="busy ? 'cursor-progress opacity-60' : ''">
            <Fa :icon="realm === 'server' ? faServer : faKey" />
            {{ busy ? 'Signing in…' : 'Sign in' }}
          </button>
        </div>
      </form>
    </div>
  </main>
</template>
