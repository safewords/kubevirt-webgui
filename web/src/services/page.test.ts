import { effectScope, nextTick, ref } from 'vue'
import { afterEach, expect, it } from 'vitest'
import { gateway, type Hello } from '@/api/gateway'
import { insideApp, page, usePageTitle } from './page'

afterEach(() => (gateway.hello.value = null))

it('goes to another page', () => {
  page.go('#somewhere')
  expect(location.hash).toBe('#somewhere')
})

it.each([
  ['/n/vm/lab/web-1/hardware', '/n/vm/lab/web-1/hardware'],
  ['/console/lab/web-1?kind=serial#end', '/console/lab/web-1?kind=serial#end'],
  ['/', '/'],
])('comes back to %s', (next, to) => expect(insideApp(next)).toBe(to))

it.each([undefined, null, ['/dc', '/dc'], '', 'dc', 'https://evil.example/', 'javascript:alert(1)', '//evil.example', '//', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/.//evil.example', '/x/..//evil.example', '/login', '/login?next=/login'])(
  'does not follow %j',
  (next) => expect(insideApp(next)).toBe('/'),
)

it('names the page, then the app', async () => {
  const name = ref<string>()
  const scope = effectScope()
  scope.run(() => usePageTitle(() => ['Hardware', name.value]))
  expect(document.title).toBe('Hardware · kubevirt-webgui')
  name.value = 'web-1'
  gateway.hello.value = { server: { product: 'Machines' } } as Hello
  await nextTick()
  expect(document.title).toBe('Hardware · web-1 · Machines')
  scope.stop()
})
