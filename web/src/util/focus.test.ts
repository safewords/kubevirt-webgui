import { beforeEach, expect, it } from 'vitest'
import { passFocusOn } from './focus'

beforeEach(() => {
  document.body.innerHTML = '<h1>App</h1><main><h1>Nodes</h1><div id="error"><button>Try again</button></div></main><dialog open><h2>Edit</h2><p><button>Try again</button></p></dialog><div id="loose"></div>'
})
const at = (selector: string) => document.querySelector<HTMLElement>(selector)!

it('gives the focus to the heading of the page or dialog', () => {
  at('main button').focus()
  passFocusOn(at('#error'))
  expect(document.activeElement).toBe(at('main h1'))
  at('dialog button').focus()
  passFocusOn(at('dialog p'))
  expect(document.activeElement).toBe(at('dialog h2'))
})

it('leaves the focus alone when it is somewhere else, or when there is no heading', () => {
  at('dialog button').focus()
  passFocusOn(at('#error'))
  passFocusOn(null)
  expect(document.activeElement).toBe(at('dialog button'))
  at('dialog h2').remove()
  passFocusOn(at('dialog p'))
  expect(document.activeElement).toBe(at('dialog button'))
})
