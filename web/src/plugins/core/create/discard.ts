/**
 * A form that asks before it throws away what was typed into it. Escape, the
 * X, Cancel and a click beside the dialog all go through `leave`.
 */
import { ref } from 'vue'
import { confirm } from '@/services/dialogs'

export function useDiscard(what: string, close: () => void) {
  const touched = ref(false)
  /** Something was filled in: listen for `input` and `change` around the form. */
  const touch = () => void (touched.value = true)
  async function leave() {
    if (touched.value && !(await confirm({ title: `Discard ${what}?`, message: 'What you filled in here will be lost.', confirmText: 'Discard', danger: true }))) return
    close()
  }
  return { touch, leave }
}
