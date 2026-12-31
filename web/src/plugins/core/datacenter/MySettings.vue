<script setup lang="ts">
/** Per-browser preferences. */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { faPalette, faFolderTree, faFolderPlus, faXmark, faBroom, faUser } from '@fortawesome/free-solid-svg-icons'
import type { ObjectContext } from '@/plugins/registry'
import { registry, byOrder } from '@/plugins/registry'
import Field from '@/components/ui/Field.vue'
import { useUi } from '@/stores/ui'
import { useSession } from '@/stores/session'
import { useCluster } from '@/stores/cluster'
import { confirm } from '@/services/dialogs'
import { isDnsLabel, dateTime } from '@/util/format'

defineProps<{ ctx: ObjectContext }>()
const ui = useUi()
const session = useSession()
const cluster = useCluster()
const router = useRouter()

const views = computed(() => [...registry.treeViews].sort(byOrder))
const namespace = ref('')
const problem = ref<string | null>(null)
const field = ref<HTMLElement | null>(null)

function addNamespace() {
  const name = namespace.value.trim()
  problem.value = !isDnsLabel(name) ? 'Use lowercase letters, digits and dashes; up to 63 characters.' : ui.extraNamespaces.includes(name) ? `${name} is in the list already.` : null
  if (problem.value) return
  ui.extraNamespaces = [...ui.extraNamespaces, name].sort()
  namespace.value = ''
}

function removeNamespace(name: string) {
  ui.extraNamespaces = ui.extraNamespaces.filter((n) => n !== name)
  // Its button is gone, and focus with it.
  field.value!.querySelector('input')!.focus()
}

async function clearPreferences() {
  const ok = await confirm({ title: 'Reset preferences', message: 'This browser forgets its layout, theme, tree state and extra namespaces, and the page loads again. You stay signed in.', confirmText: 'Reset preferences', danger: true })
  if (!ok) return
  try {
    for (const key of ['kve.ui', 'ceph-panel-tab']) localStorage.removeItem(key)
  } catch {
    /* nothing stored */
  }
  router.go(0)
}
</script>

<template>
  <div class="grid gap-3 p-3 xl:grid-cols-2">
    <section class="card min-w-0">
      <h2 class="card-header"><Fa :icon="faUser" class="text-fg-muted" /> Account</h2>
      <dl class="kv p-3">
        <dt>User</dt>
        <dd class="mono break-all">{{ session.user?.username }}</dd>
        <dt>Groups</dt>
        <dd class="flex flex-wrap gap-1"><span v-for="g in session.user?.groups" :key="g" class="chip mono h-auto! min-h-5 break-all whitespace-normal!">{{ g }}</span></dd>
        <dt>Home namespace</dt>
        <dd>{{ session.user?.homeNamespace ?? '—' }}</dd>
        <dt>Session expires</dt>
        <dd>{{ session.expires ? dateTime(session.expires * 1000) : '—' }}</dd>
      </dl>
    </section>

    <section class="card">
      <h2 class="card-header"><Fa :icon="faPalette" class="text-fg-muted" /> Appearance</h2>
      <div class="grid gap-3 p-3 sm:grid-cols-2">
        <Field v-slot="f" label="Theme">
          <select v-bind="f" v-model="ui.theme" class="input">
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            <option value="system">Follow the system</option>
          </select>
        </Field>
        <Field v-slot="f" label="Resource tree view">
          <select v-bind="f" v-model="ui.treeView" class="input">
            <option v-for="v in views" :key="v.id" :value="v.id">{{ v.title }}</option>
          </select>
        </Field>
        <div class="sm:col-span-2">
          <label class="flex min-h-6 items-center gap-2"><input v-model="ui.taskPanelOpen" type="checkbox" class="accent-[var(--accent)]" /> Show the task and cluster log panel</label>
        </div>
      </div>
    </section>

    <section class="card xl:col-span-2">
      <h2 class="card-header"><Fa :icon="faFolderTree" class="text-fg-muted" /> Extra namespaces</h2>
      <div class="space-y-3 p-3">
        <p class="text-fg-muted">
          <template v-if="cluster.canListNamespaces">You can list namespaces, so every one of them is shown already. Nothing needs to be added here.</template>
          <template v-else>Your account cannot list namespaces. Add those you have access to, so their VMs and disks appear in the tree and pickers.</template>
        </p>
        <form ref="field" class="flex flex-wrap items-start gap-2" novalidate @submit.prevent="addNamespace">
          <Field v-slot="f" label="Namespace" :error="problem" class="w-64 max-w-full">
            <input v-bind="f" v-model="namespace" class="input mono" placeholder="team-vms" autocomplete="off" @input="problem = null" />
          </Field>
          <button type="submit" class="btn mt-5"><Fa :icon="faFolderPlus" /> Add</button>
        </form>
        <ul v-if="ui.extraNamespaces.length" class="flex flex-wrap gap-1.5" aria-label="Extra namespaces">
          <li v-for="ns in ui.extraNamespaces" :key="ns" class="chip mono h-7! bg-accent-soft pr-0.5! text-accent">
            {{ ns }}
            <button type="button" class="flex size-6 items-center justify-center rounded hover:text-bad" :aria-label="`Remove ${ns}`" @click="removeNamespace(ns)"><Fa :icon="faXmark" /></button>
          </li>
        </ul>
        <p v-else class="text-fg-muted">None added</p>
      </div>
    </section>

    <div class="xl:col-span-2">
      <button type="button" class="btn btn-danger" @click="clearPreferences"><Fa :icon="faBroom" /> Reset local preferences</button>
    </div>
  </div>
</template>
