import { ref, watch } from 'vue'

/** The time, moving on every second for as long as something shown runs. */
export function useNow(running: () => boolean) {
  const now = ref(Date.now())
  watch(
    running,
    (on, _, onCleanup) => {
      now.value = Date.now()
      if (!on) return
      const timer = setInterval(() => (now.value = Date.now()), 1000)
      onCleanup(() => clearInterval(timer))
    },
    { immediate: true },
  )
  return now
}
