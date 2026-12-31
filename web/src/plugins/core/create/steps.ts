/** Where a wizard is, which steps have a problem, and when to say so. */
import { computed, reactive, ref, watch } from 'vue'

export interface Problem {
  text: string
  /** Nothing was chosen yet: said once the step has been left, not before the person got to it. */
  missing?: boolean
}
/** Per step, what is wrong with which field. */
export type Problems<Step extends string> = Partial<Record<Step, Record<string, Problem>>>

export function useSteps<Step extends string>(steps: readonly Step[], problems: () => Problems<Step>) {
  const step = ref(steps[0]) as { value: Step }
  const left = reactive(new Set<string>())
  // The last step sums everything up, so by then every step has been seen.
  watch(() => step.value, (now, before) => (now === steps.at(-1) ? steps : [before]).forEach((id) => left.add(id)), { flush: 'sync' })

  const texts = (id: Step) => Object.values<Problem>(problems()[id] ?? {}).map((p) => p.text)
  const invalid = computed(() => steps.filter((id) => texts(id).length))
  const marked = computed(() => invalid.value.filter((id) => left.has(id)))

  /** What to say at a field of the step on screen. */
  function errorAt(field: string): string | null {
    const found = problems()[step.value]?.[field]
    return found && (!found.missing || left.has(step.value)) ? found.text : null
  }
  /** Go to the first step with a problem, if there is one. */
  function goToProblem(): boolean {
    if (!invalid.value.length) return false
    step.value = invalid.value[0]
    return true
  }
  return { step: step as typeof step & ReturnType<typeof ref<Step>>, invalid, marked, texts, errorAt, goToProblem }
}
