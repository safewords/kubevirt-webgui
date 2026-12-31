import { beforeEach, expect, it } from 'vitest'
import { registry } from '@/plugins/registry'
import { startApp } from '@/test/app'

beforeEach(() => startApp())

it('adds the network screens of a VM and of the datacenter', () => {
  const titles = (kind: string, ids: string[]) => registry.panels.filter((p) => p.kind === kind && ids.includes(p.id)).map((p) => p.title)
  expect(titles('vm', ['network', 'services', 'firewall'])).toEqual(['Network', 'Services', 'Firewall'])
  expect(titles('datacenter', ['networks'])).toEqual(['Networks'])
  expect(registry.panels.find((p) => p.kind === 'vm' && p.id === 'firewall')!.requires).toEqual(['networking.k8s.io/v1/networkpolicies'])
})
