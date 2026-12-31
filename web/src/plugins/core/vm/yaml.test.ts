import { expect, it } from 'vitest'
import { loadYaml } from './yaml'

it('reads a document with nothing in it as nothing', () => {
  for (const empty of ['', '\n  \n', '#cloud-config\n', '---\n# later\n...']) expect(loadYaml(empty)).toBeNull()
  expect(loadYaml('---\na: 1')).toEqual({ a: 1 })
  expect(() => loadYaml('a: [')).toThrow()
})
