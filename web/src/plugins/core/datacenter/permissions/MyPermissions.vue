<script setup lang="ts">
/** What the signed-in user may do: a KubeVirt matrix, then the raw rules. */
import { computed, ref, watch } from 'vue'
import { faCircleCheck, faCircleXmark, faCircleQuestion, faRotate, faUser } from '@fortawesome/free-solid-svg-icons'
import { gateway, errorMessage } from '@/api/gateway'
import { useSession } from '@/stores/session'
import { can } from '@/stores/access'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import ScrollArea from '@/components/ui/ScrollArea.vue'
import { plural } from '../helpers'

const props = defineProps<{ namespaces: string[]; initial: string }>()
const session = useSession()
const namespace = ref(props.initial)

interface Rule {
  verbs: string[]
  apiGroups?: string[]
  resources?: string[]
  resourceNames?: string[]
}
interface NonResourceRule {
  verbs: string[]
  nonResourceURLs: string[]
}

interface Rules {
  resourceRules: Rule[]
  nonResourceRules: NonResourceRule[]
  incomplete: boolean
  evaluationError?: string
}

/** Of the namespace shown, or `null`: another namespace's rules must never stand in for them. */
const rules = ref<Rules | null>(null)
const error = ref<string | null>(null)
const filter = ref('')

async function load() {
  const asked = namespace.value
  rules.value = null
  error.value = null
  try {
    const status = await gateway.call<Partial<Rules> | null>('access.rules', { namespace: asked })
    if (asked !== namespace.value) return
    rules.value = { resourceRules: [], nonResourceRules: [], incomplete: false, ...status }
  } catch (e) {
    if (asked === namespace.value) error.value = errorMessage(e)
  }
}
watch(namespace, load, { immediate: true })

const shownRules = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const all = rules.value?.resourceRules ?? []
  if (!q) return all
  return all.filter((r) => [...(r.apiGroups ?? []), ...(r.resources ?? []), ...r.verbs, ...(r.resourceNames ?? [])].some((x) => x.toLowerCase().includes(q)))
})

interface MatrixRow {
  label: string
  group: string
  resource: string
  subresource?: string
  verbs: string[]
}

const MATRIX: MatrixRow[] = [
  { label: 'Virtual machines', group: 'kubevirt.io', resource: 'virtualmachines', verbs: ['list', 'get', 'create', 'update', 'patch', 'delete'] },
  { label: 'VM instances', group: 'kubevirt.io', resource: 'virtualmachineinstances', verbs: ['list', 'get', 'delete'] },
  { label: 'Start', group: 'subresources.kubevirt.io', resource: 'virtualmachines', subresource: 'start', verbs: ['update'] },
  { label: 'Stop', group: 'subresources.kubevirt.io', resource: 'virtualmachines', subresource: 'stop', verbs: ['update'] },
  { label: 'Restart', group: 'subresources.kubevirt.io', resource: 'virtualmachines', subresource: 'restart', verbs: ['update'] },
  { label: 'Pause', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'pause', verbs: ['update'] },
  { label: 'VNC console', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'vnc', verbs: ['get'] },
  { label: 'Serial console', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'console', verbs: ['get'] },
  { label: 'Guest agent info', group: 'subresources.kubevirt.io', resource: 'virtualmachineinstances', subresource: 'guestosinfo', verbs: ['get'] },
  { label: 'Migrations', group: 'kubevirt.io', resource: 'virtualmachineinstancemigrations', verbs: ['list', 'create', 'delete'] },
  { label: 'Snapshots', group: 'snapshot.kubevirt.io', resource: 'virtualmachinesnapshots', verbs: ['list', 'create', 'delete'] },
  { label: 'Restores', group: 'snapshot.kubevirt.io', resource: 'virtualmachinerestores', verbs: ['create'] },
  { label: 'Clones', group: 'clone.kubevirt.io', resource: 'virtualmachineclones', verbs: ['create'] },
  { label: 'DataVolumes', group: 'cdi.kubevirt.io', resource: 'datavolumes', verbs: ['list', 'create', 'delete'] },
  { label: 'Disk uploads', group: 'upload.cdi.kubevirt.io', resource: 'uploadtokenrequests', verbs: ['create'] },
  { label: 'Persistent volume claims', group: '', resource: 'persistentvolumeclaims', verbs: ['list', 'create', 'patch', 'delete'] },
  { label: 'Services', group: '', resource: 'services', verbs: ['list', 'create', 'delete'] },
  { label: 'Secrets', group: '', resource: 'secrets', verbs: ['list', 'create'] },
  { label: 'Role bindings', group: 'rbac.authorization.k8s.io', resource: 'rolebindings', verbs: ['list', 'create', 'delete'] },
  { label: 'ServiceAccount tokens', group: '', resource: 'serviceaccounts', subresource: 'token', verbs: ['create'] },
]
const ALL_VERBS = ['list', 'get', 'create', 'update', 'patch', 'delete']

const ANSWERS = {
  yes: { icon: faCircleCheck, tone: 'text-ok', text: 'allowed' },
  no: { icon: faCircleXmark, tone: 'text-fg-subtle', text: 'not allowed' },
  unknown: { icon: faCircleQuestion, tone: 'animate-pulse text-fg-subtle', text: 'not known yet' },
}
function answer(row: MatrixRow, verb: string) {
  if (!row.verbs.includes(verb)) return null
  const allowed = can({ verb, group: row.group, resource: row.resource, subresource: row.subresource, namespace: namespace.value })
  return ANSWERS[allowed === undefined ? 'unknown' : allowed ? 'yes' : 'no']
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <span class="flex items-center gap-2 text-fg-muted"><Fa :icon="faUser" /> <span class="mono break-all text-fg">{{ session.user?.username }}</span></span>
      <span v-for="g in session.user?.groups" :key="g" class="chip mono h-auto! min-h-5 break-all whitespace-normal!">{{ g }}</span>
      <label class="ml-auto flex items-center gap-2 text-fg-muted">
        Namespace
        <select v-model="namespace" class="input w-56 max-w-full">
          <option v-for="ns in namespaces" :key="ns" :value="ns">{{ ns }}</option>
        </select>
      </label>
      <button type="button" class="btn" @click="load"><Fa :icon="faRotate" :spin="!rules && !error" /> Refresh</button>
    </div>

    <section>
      <h2 class="panel-title mb-2">Virtualization permissions in {{ namespace }}</h2>
      <ScrollArea class="relative" :label="`Virtualization permissions in ${namespace}`">
        <table class="table-dense">
          <thead>
            <tr>
              <th scope="col">Resource</th>
              <th v-for="verb in ALL_VERBS" :key="verb" scope="col" class="w-20 text-center!">{{ verb }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in MATRIX" :key="row.label">
              <th scope="row" class="static! bg-transparent! font-normal! text-fg!">
                {{ row.label }}
                <span class="mono ml-1 text-xs text-fg-muted">{{ row.group ? `${row.group}/` : '' }}{{ row.resource }}{{ row.subresource ? `/${row.subresource}` : '' }}</span>
              </th>
              <td v-for="verb in ALL_VERBS" :key="verb" class="text-center">
                <span v-if="answer(row, verb)" :title="answer(row, verb)!.text">
                  <Fa :icon="answer(row, verb)!.icon" :class="answer(row, verb)!.tone" />
                  <span class="sr-only">{{ answer(row, verb)!.text }}</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </ScrollArea>
    </section>

    <section>
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h2 class="panel-title">Effective rules in {{ namespace }}</h2>
        <span v-if="rules" class="chip">{{ rules.resourceRules.length }}</span>
        <input v-model="filter" type="search" class="input ml-auto w-56" placeholder="Filter rules" aria-label="Filter rules" />
      </div>
      <LoadError v-if="error" what="your permissions" :error="error" @retry="load" />
      <Notice v-if="rules?.incomplete" kind="warning" class="mb-2">The API server says this list is not complete{{ rules.evaluationError ? `: ${rules.evaluationError}` : '' }}. Some authorizers, such as webhooks, cannot list their rules.</Notice>
      <ScrollArea v-if="!error" class="relative" :label="`Effective rules in ${namespace}`">
        <table class="table-dense">
          <thead>
            <tr><th scope="col" class="w-64">API groups</th><th scope="col">Resources</th><th scope="col" class="w-56">Names</th><th scope="col" class="w-72">Verbs</th></tr>
          </thead>
          <tbody>
            <tr v-for="(rule, i) in shownRules" :key="i">
              <td class="mono whitespace-normal!">{{ (rule.apiGroups ?? []).map((g) => g || 'core').join(', ') }}</td>
              <td class="mono min-w-48 whitespace-normal!">{{ (rule.resources ?? []).join(', ') }}</td>
              <td class="mono whitespace-normal! text-fg-muted">{{ (rule.resourceNames ?? []).join(', ') || 'any' }}</td>
              <td class="whitespace-normal!">
                <span v-for="verb in rule.verbs" :key="verb" class="chip mr-1" :class="verb === '*' ? 'bg-accent-soft text-accent' : ''">{{ verb }}</span>
              </td>
            </tr>
            <tr v-if="!shownRules.length">
              <td colspan="4" class="h-12 text-center text-fg-muted">{{ !rules ? 'Loading…' : rules.resourceRules.length ? 'No rules match this filter' : 'You may do nothing in this namespace' }}</td>
            </tr>
          </tbody>
        </table>
      </ScrollArea>
      <details v-if="rules?.nonResourceRules.length" class="mt-2">
        <summary class="min-h-6 cursor-pointer text-fg-muted">{{ plural(rules.nonResourceRules.length, 'rule') }} for URLs that are not resources</summary>
        <div class="mt-1 space-y-1">
          <div v-for="(rule, i) in rules.nonResourceRules" :key="i" class="mono text-xs break-all">{{ rule.verbs.join(',') }} {{ rule.nonResourceURLs.join(' ') }}</div>
        </div>
      </details>
    </section>
  </div>
</template>
