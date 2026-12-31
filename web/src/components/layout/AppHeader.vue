<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import {
  faPlus, faRightFromBracket, faUser, faMoon, faSun, faCircleHalfStroke, faBars, faBook, faCircle, faGear, faPuzzlePiece,
} from '@fortawesome/free-solid-svg-icons'
import { gateway } from '@/api/gateway'
import { useSession } from '@/stores/session'
import { useCluster } from '@/stores/cluster'
import { useUi } from '@/stores/ui'
import { registry, byOrder } from '@/plugins/registry'
import DropdownMenu, { type MenuItem } from '@/components/ui/DropdownMenu.vue'
import { openDialog } from '@/services/dialogs'
import GlobalSearch from './GlobalSearch.vue'
import TreeDrawer from './TreeDrawer.vue'

const session = useSession()
const cluster = useCluster()
const ui = useUi()
const router = useRouter()

// One Create menu: the primary items (Create VM) first, the rest after a divider.
const createItems = computed(() => registry.createItems.filter((c) => !c.requires || c.requires.every((r) => cluster.has(r))).sort(byOrder))
const createMenu = computed<MenuItem[]>(() => {
  const primary = createItems.value.filter((c) => c.primary)
  const rest = createItems.value.filter((c) => !c.primary)
  return [...primary, ...rest].map((c, index) => ({ id: c.id, title: c.title, icon: c.icon, divider: index === primary.length && primary.length > 0, run: () => c.run() }))
})

const THEMES = [
  { theme: 'dark', title: 'Dark theme', icon: faMoon },
  { theme: 'light', title: 'Light theme', icon: faSun },
  { theme: 'system', title: 'System theme', icon: faCircleHalfStroke },
] as const

const userMenu = computed<MenuItem[]>(() => [
  ...THEMES.map(({ theme, title, icon }) => ({ id: `theme-${theme}`, title, icon, hint: ui.theme === theme ? '✓ in use' : '', run: () => void (ui.theme = theme) })),
  { id: 'settings', title: 'My settings', icon: faGear, divider: true, run: () => router.push({ name: 'datacenter', params: { panel: 'my-settings' } }) },
  { id: 'extensions', title: 'Extensions', icon: faPuzzlePiece, run: () => router.push({ name: 'datacenter', params: { panel: 'extensions' } }) },
  // With open access there is no one to sign out.
  ...(session.open ? [] : [{ id: 'logout', title: 'Sign out', icon: faRightFromBracket, divider: true, run: () => session.logout() }]),
])

const connection = computed(() => {
  switch (gateway.state.value) {
    case 'open':
      return { class: 'text-ok', label: gateway.latency.value !== null ? `Connected · ${gateway.latency.value} ms` : 'Connected' }
    case 'connecting':
      return { class: 'text-warn animate-pulse', label: 'Connecting…' }
    default:
      return { class: 'text-bad', label: 'Disconnected, reconnecting…' }
  }
})
</script>

<template>
  <header class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface-1 px-3 py-1.5 md:h-11 md:flex-nowrap md:py-0">
    <!-- Where there is no room for the tree beside the page. -->
    <button type="button" class="btn md:hidden" @click="openDialog(TreeDrawer)"><Fa :icon="faBars" /> Menu</button>
    <RouterLink :to="{ name: 'datacenter' }" class="flex min-h-6 items-center gap-2 max-[400px]:hidden md:shrink-0 md:pr-2">
      <img src="@/assets/logo.svg" class="size-6 shrink-0" alt="" />
      <span class="truncate text-[14px] font-semibold tracking-tight max-md:sr-only">{{ session.hello?.server.product ?? 'kubevirt-webgui' }}</span>
      <span class="hidden text-xs whitespace-nowrap text-fg-subtle 2xl:inline">
        {{ cluster.kubevirtVersion ? `KubeVirt ${cluster.kubevirtVersion}` : '' }}
        {{ cluster.kubernetesVersion ? `· Kubernetes ${cluster.kubernetesVersion}` : '' }}
      </span>
    </RouterLink>

    <GlobalSearch class="mx-auto w-full max-md:order-last md:max-w-md" />

    <div class="flex min-w-0 items-center gap-2 max-md:ml-auto">
      <span class="flex items-center gap-1.5 text-xs text-fg-muted max-md:sr-only" :title="connection.label">
        <Fa :icon="faCircle" class="text-[7px]" :class="connection.class" />
        <span class="max-xl:sr-only">{{ connection.label }}</span>
      </span>
      <a class="btn btn-ghost" href="https://kubevirt.io/user-guide/" target="_blank" rel="noopener" title="KubeVirt documentation, in a new tab">
        <Fa :icon="faBook" /><span class="max-lg:sr-only">Documentation</span>
      </a>
      <DropdownMenu v-if="createMenu.length" :items="createMenu" :icon="faPlus" title="Create" align="right" button-class="btn-primary" />
      <DropdownMenu :items="userMenu" align="right" button-class="btn-ghost">
        <template #button>
          <Fa :icon="faUser" />
          <span class="max-w-[220px] truncate max-md:sr-only"><span class="sr-only">Account: </span>{{ session.displayName }}</span>
        </template>
      </DropdownMenu>
    </div>
  </header>
</template>
