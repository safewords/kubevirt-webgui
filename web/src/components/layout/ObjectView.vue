<script setup lang="ts">
/**
 * One object on screen: its heading and toolbar, the panel menu down the
 * side, and the chosen panel. Everything but the frame comes from plugins.
 */
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { registry, byOrder, type ActionDef, type ObjectContext, type PanelDef } from '@/plugins/registry'
import { useCluster } from '@/stores/cluster'
import { useObjectContext } from './objectContext'
import { can } from '@/stores/access'
import { routeTo } from '@/util/nav'
import DropdownMenu, { type MenuItem } from '@/components/ui/DropdownMenu.vue'
import LoadError from '@/components/ui/LoadError.vue'
import Notice from '@/components/ui/Notice.vue'
import { errorMessage } from '@/api/gateway'
import { toast } from '@/services/dialogs'
import { usePageTitle } from '@/services/page'

const props = defineProps<{ kind: string; name?: string; namespace?: string; panel?: string }>()
const cluster = useCluster()

const { kind, ctx, primary } = useObjectContext(props)

const served = (def: { requires?: string[] }) => !def.requires || def.requires.every((r) => cluster.has(r))

const panels = computed<PanelDef[]>(() => registry.panels.filter((p) => p.kind === props.kind && served(p) && (!p.when || p.when(ctx))).sort(byOrder))
const activePanel = computed(() => panels.value.find((p) => p.id === props.panel) ?? panels.value.find((p) => p.id === kind.value?.defaultPanel) ?? panels.value[0])

const groupedPanels = computed(() => {
  const groups: Array<{ group: string | null; panels: PanelDef[] }> = []
  for (const panel of panels.value) {
    const group = panel.group ?? null
    const last = groups[groups.length - 1]
    if (last && last.group === group) last.panels.push(panel)
    else groups.push({ group, panels: [panel] })
  }
  return groups
})

function allowed(action: ActionDef): boolean | undefined {
  if (!action.access) return true
  const answers = [action.access(ctx)].flat().map(can)
  if (answers.includes(false)) return false
  return answers.includes(undefined) ? undefined : true
}
const disabled = (action: ActionDef) => (action.enabled ? !action.enabled(ctx) : false) || allowed(action) !== true

/** Under way: a second click while the first still asks or works does nothing. */
const running = reactive(new Set<string>())
async function perform(action: ActionDef) {
  if (running.has(action.id)) return
  running.add(action.id)
  try {
    await action.run(ctx)
  } catch (e) {
    toast('error', title(action), errorMessage(e))
  } finally {
    running.delete(action.id)
  }
}

const actions = computed(() => registry.actions.filter((a) => a.kind === props.kind && served(a) && (!a.visible || a.visible(ctx))).sort(byOrder))
function title(action: ActionDef) {
  return typeof action.title === 'function' ? action.title(ctx) : action.title
}
function toItem(action: ActionDef): MenuItem {
  return {
    id: action.id,
    title: title(action),
    icon: action.icon,
    danger: action.danger,
    divider: action.divider,
    disabled: disabled(action),
    hint: allowed(action) === false ? 'No permission' : undefined,
    run: () => void perform(action),
  }
}
const primaryActions = computed(() => actions.value.filter((a) => (a.group ?? 'primary') === 'primary'))
const menus = computed(() =>
  (['power', 'console', 'more'] as const)
    .map((group) => ({ group, items: actions.value.filter((a) => a.group === group).map(toItem) }))
    .filter((m) => m.items.length),
)
const menuTitles: Record<string, string> = { power: 'Shutdown', console: 'Console', more: 'More' }

const heading = computed(() => (kind.value?.heading ? kind.value.heading(ctx) : `${kind.value?.title ?? props.kind} ${props.name ?? ''}`))

usePageTitle(() => [props.name ?? kind.value?.title, activePanel.value?.title])

/** "virtual machine", "USB device": the title inside a sentence. */
const thing = computed(() => kind.value!.title.replace(/\b[A-Z](?=[a-z])/g, (letter) => letter.toLowerCase()))
/** A machine can run without a VirtualMachine, and a disk be on its way without a claim. */
const remains = computed(() => Object.values(ctx.related).find((object) => object)?.kind)

// On a phone the panels are a strip: keep the one on screen in sight.
const nav = ref<HTMLElement | null>(null)
watch(
  () => [activePanel.value?.id, panels.value.length],
  async () => {
    await nextTick()
    nav.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  },
  { immediate: true },
)
</script>

<template>
  <main v-if="kind" class="flex h-full min-h-0 flex-col bg-surface-0">
    <div class="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface-1 px-3 py-1.5 md:h-11 md:flex-nowrap md:py-0">
      <Fa :icon="kind.icon" class="text-accent" />
      <h1 class="min-w-0 truncate text-[14px] font-semibold max-md:flex-1 max-md:whitespace-normal max-md:break-words" :title="heading">{{ heading }}</h1>
      <component :is="kind.status" v-if="kind.status" :ctx="ctx" />
      <div class="flex flex-wrap items-center justify-end gap-1.5 md:ml-auto md:shrink-0 md:flex-nowrap">
        <button
          v-for="action in primaryActions"
          :key="action.id"
          type="button"
          class="btn"
          :class="action.danger ? 'btn-danger' : ''"
          :disabled="disabled(action)"
          :title="allowed(action) === false ? 'You do not have permission for this' : title(action)"
          @click="perform(action)"
        >
          <Fa :icon="action.icon" />{{ title(action) }}
        </button>
        <DropdownMenu
          v-for="menu in menus"
          :key="menu.group"
          :items="menu.items"
          :split="menu.group === 'power'"
          :title="menu.group === 'power' ? undefined : menuTitles[menu.group]"
          :icon="menu.group === 'more' ? undefined : menu.items[0].icon"
          align="right"
        />
      </div>
    </div>

    <div class="flex min-h-0 flex-1 max-md:flex-col">
      <nav
        ref="nav"
        :aria-label="`Panels of ${heading}`"
        class="flex shrink-0 overflow-x-auto border-b border-line bg-surface-1 md:block md:w-52 md:overflow-x-hidden md:overflow-y-auto md:border-r md:border-b-0 md:py-1.5"
      >
        <template v-for="(g, gi) in groupedPanels" :key="gi">
          <div v-if="g.group" class="px-3 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-fg-subtle uppercase max-md:hidden">{{ g.group }}</div>
          <RouterLink
            v-for="panel in g.panels"
            :key="panel.id"
            :to="routeTo({ kind: kind.id, name, namespace }, panel.id)"
            :aria-current="activePanel.id === panel.id ? 'page' : undefined"
            class="flex h-8 w-full shrink-0 items-center gap-2.5 px-3 text-left max-md:h-9 max-md:w-auto"
            :class="activePanel.id === panel.id ? 'bg-selection font-medium text-fg shadow-[inset_0_-3px_0_var(--accent)] md:shadow-[inset_3px_0_0_var(--accent)]' : 'text-fg-muted hover:bg-surface-3 hover:text-fg'"
          >
            <Fa :icon="panel.icon" class="w-4" :class="activePanel.id === panel.id ? 'text-accent' : ''" />
            <span class="truncate">{{ panel.title }}</span>
          </RouterLink>
        </template>
      </nav>

      <div role="region" :aria-label="activePanel ? `${heading}: ${activePanel.title}` : heading" tabindex="0" class="min-h-0 min-w-0 flex-1 overflow-auto">
        <h2 v-if="activePanel" class="sr-only">{{ activePanel.title }}</h2>
        <div v-if="kind.resource && !ctx.object && primary.error.value" class="p-4">
          <LoadError :what="`this ${thing}`" :error="primary.error.value" @retry="primary.retry()" />
        </div>
        <div v-else-if="kind.resource && ctx.synced && !ctx.object" class="p-4">
          <Notice kind="warning" :title="`There is no ${thing} ${name}`">
            <template v-if="remains">Only a {{ remains }} of that name exists{{ namespace ? ` in ${namespace}` : '' }}, so there is nothing to manage here.</template>
            <template v-else>It may have been deleted or renamed{{ namespace ? `, or be in another namespace than ${namespace}` : '' }}.</template>
          </Notice>
        </div>
        <component :is="activePanel.component" v-else-if="activePanel" :key="activePanel.id" :ctx="ctx" />
        <div v-else class="p-4">
          <Notice kind="empty">There is nothing to show here.</Notice>
        </div>
      </div>
    </div>
  </main>
  <main v-else class="p-6">
    <h1 class="sr-only">Unknown page</h1>
    <Notice kind="warning" title="Unknown kind of object">Nothing here shows a “{{ props.kind }}”. The plugin that does may be turned off, or need something the cluster does not serve.</Notice>
  </main>
</template>
