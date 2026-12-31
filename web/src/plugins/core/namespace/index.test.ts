import { beforeEach, expect, it } from 'vitest'
import { registry } from '@/plugins/registry'
import { startApp } from '@/test/app'

beforeEach(() => startApp())

const panels = () => registry.panels.filter((p) => p.kind === 'namespace').sort((a, b) => a.order! - b.order!)

it('gives a namespace its screens, in order', () => {
  expect(panels().map((p) => p.title)).toEqual(['Summary', 'Quotas', 'Permissions', 'Firewall', 'Events', 'YAML'])
})

it('offers the firewall only where there are network policies', () => {
  expect(panels().filter((p) => p.requires).map((p) => [p.id, p.requires])).toEqual([['firewall', ['networking.k8s.io/v1/networkpolicies']]])
})
