/** What a dialog's own save button does: one save at a time, and the server's reason when it is refused. */
import { ref } from 'vue'
import { errorMessage } from '@/api/gateway'

export function useSaving() {
  const busy = ref(false)
  const error = ref<string | null>(null)

  /** Whether `action` was carried out. */
  async function saving(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    error.value = null
    try {
      await action()
      return true
    } catch (e) {
      error.value = errorMessage(e)
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, error, saving }
}
