import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { useSteps, type Problems } from './steps'

const steps = ['general', 'disks', 'confirm'] as const
type Step = (typeof steps)[number]

function start(found: Problems<Step>) {
  const problems = ref(found)
  return { problems, ...useSteps(steps, () => problems.value as Problems<Step>) }
}

describe('the steps of a wizard', () => {
  it('names a missing value only once the step has been left', () => {
    const { step, errorAt, marked, invalid } = start({ general: { name: { text: 'A name is required', missing: true }, tags: { text: 'Not a tag' } } })
    expect([errorAt('name'), errorAt('tags'), errorAt('description')]).toEqual([null, 'Not a tag', null])
    expect([invalid.value, marked.value]).toEqual([['general'], []])
    step.value = 'disks'
    expect(marked.value).toEqual(['general'])
    expect(errorAt('name')).toBeNull()
    step.value = 'general'
    expect(errorAt('name')).toBe('A name is required')
  })
  it('has seen every step at the last one', () => {
    const { step, marked, texts } = start({ disks: { size: { text: 'Too small' } } })
    step.value = 'confirm'
    expect(marked.value).toEqual(['disks'])
    expect([texts('disks'), texts('general')]).toEqual([['Too small'], []])
  })
  it('goes to the first step with a problem', () => {
    const { step, problems, goToProblem } = start({ disks: { size: { text: 'Too small' } } })
    step.value = 'confirm'
    expect([goToProblem(), step.value]).toEqual([true, 'disks'])
    problems.value = {}
    expect([goToProblem(), step.value]).toEqual([false, 'disks'])
  })
})
