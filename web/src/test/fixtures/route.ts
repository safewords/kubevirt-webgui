import type { App } from 'vue'

/** The page a story's app is on. */
export function whereItIs(): string {
  const root = [...document.querySelectorAll('*')].find((el) => '__vue_app__' in el) as unknown as { __vue_app__: App }
  return root.__vue_app__.config.globalProperties.$router.currentRoute.value.fullPath
}
