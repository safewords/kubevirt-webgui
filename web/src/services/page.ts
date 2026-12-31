/** Going to another page, and what the browser calls this one. */
import { watchEffect } from 'vue'
import { gateway } from '@/api/gateway'

export const page = {
  /** Load another page. That leaves nothing of this one's state behind. */
  go(url: string) {
    window.location.assign(url)
  },
}

/**
 * `?next=` as an address inside this app. It comes out of a link, which anyone
 * can write: whatever could lead to another site becomes the start page.
 */
export function insideApp(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/')) return '/'
  // Read it the way the browser will: `/\host` and `/<tab>/host` name a host.
  const url = URL.canParse(next, location.origin) ? new URL(next, location.origin) : null
  if (url?.origin !== location.origin || url.pathname.startsWith('//') || url.pathname === '/login') return '/'
  return url.pathname + url.search + url.hash
}

/** `web-1 · Hardware · kubevirt-webgui`, kept up to date while the component is there. */
export function usePageTitle(parts: () => Array<string | undefined>) {
  watchEffect(() => {
    document.title = [...parts(), gateway.hello.value?.server.product ?? 'kubevirt-webgui'].filter(Boolean).join(' · ')
  })
}

/** Say where a new page is: its heading takes the focus, so a screen reader reads it. */
export function focusHeading() {
  const heading = document.querySelector<HTMLElement>('main h1')
  heading?.setAttribute('tabindex', '-1')
  heading?.focus({ preventScroll: true })
}
