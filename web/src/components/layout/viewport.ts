import { onScopeDispose, readonly, ref } from 'vue'

/** Whether the window is a phone's: too narrow for the tree beside the page. */
export function useNarrow() {
  const query = matchMedia('(max-width: 767px)')
  const narrow = ref(query.matches)
  const update = () => (narrow.value = query.matches)
  query.addEventListener('change', update)
  onScopeDispose(() => query.removeEventListener('change', update))
  return readonly(narrow)
}

/** The most a pane at the bottom may take: 70% of the window. */
export function useTallest() {
  const measured = () => Math.round(window.innerHeight * 0.7)
  const tallest = ref(measured())
  const update = () => (tallest.value = measured())
  window.addEventListener('resize', update)
  onScopeDispose(() => window.removeEventListener('resize', update))
  return readonly(tallest)
}
