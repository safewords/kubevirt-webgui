import { nextTick } from 'vue'
import { createRouter, createWebHistory, START_LOCATION, type Router, type RouterHistory } from 'vue-router'
import { useSession } from '@/stores/session'
import { gateway } from '@/api/gateway'
import { focusHeading, insideApp } from '@/services/page'

/** MainView reads the address itself, so nothing is shown for these by themselves. */
const Empty = {}

export function focusOnRouteChange(router: Router) {
  router.afterEach(async (to, from, failure) => {
    // Not the first page, which the browser announces, nor a change of query.
    if (failure || from === START_LOCATION || to.path === from.path) return
    await nextTick()
    focusHeading()
  })
}

export function createAppRouter(history: RouterHistory): Router {
  const router = createRouter({
    history,
    routes: [
      { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue'), meta: { public: true } },
      { path: '/console/:namespace/:name', name: 'console', component: () => import('@/views/ConsoleView.vue') },
      {
        path: '/',
        component: () => import('@/views/MainView.vue'),
        children: [
          { path: '', redirect: { name: 'datacenter' } },
          // Proxmox-style addresses: the datacenter, a cluster-scoped object, a namespaced one.
          { path: 'dc/:panel?', name: 'datacenter', component: Empty },
          { path: 'c/:kind/:name/:panel?', name: 'cluster', component: Empty },
          { path: 'n/:kind/:namespace/:name/:panel?', name: 'namespaced', component: Empty },
        ],
      },
      { path: '/:pathMatch(.*)*', redirect: '/' },
    ],
  })

  // Never hold the first render hostage to the socket: after a few seconds
  // show the login screen, which reports the connection state itself. Once:
  // being sent to that screen passes through here again.
  let patience: Promise<unknown> | undefined

  router.beforeEach(async (to) => {
    const session = useSession()
    if (session.status === 'starting') {
      gateway.connect()
      await (patience ??= Promise.race([gateway.whenHello(), new Promise((resolve) => setTimeout(resolve, 5000))]))
    }
    if (!to.meta.public && session.status !== 'authenticated') {
      return { name: 'login', query: to.fullPath !== '/' && to.fullPath !== '/dc' ? { next: to.fullPath } : {} }
    }
    if (to.name === 'login' && session.status === 'authenticated') return insideApp(to.query.next)
  })
  focusOnRouteChange(router)
  return router
}

export const router = createAppRouter(createWebHistory())
