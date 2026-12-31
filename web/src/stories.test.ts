import { expect, it } from 'vitest'
import { missingStories } from '../.storybook/kit/missingStories.js'

it('every component has its stories beside it', () => {
  expect(missingStories(process.cwd())).toEqual([])
})
