import { expect, it, vi } from 'vitest'
import type { PluginApi } from '@/plugins/registry'
import { setupDatacenter } from '.'

it('has a screen for each part of the datacenter, each once and in its group', () => {
  const panel = vi.fn()
  setupDatacenter({ panel } as unknown as PluginApi)
  const panels = panel.mock.calls.map(([p]) => p)
  expect(panels.map((p) => p.id)).toEqual(['summary', 'nodes', 'options', 'events', 'storage', 'ceph', 'migrations', 'instancetypes', 'namespaces', 'permissions', 'my-settings', 'extensions'])
  expect(panels.every((p) => p.kind === 'datacenter' && p.component)).toBe(true)
  // The menu keeps their order.
  expect(panels.map((p) => p.order)).toEqual(panels.map((p) => p.order).sort((a, b) => a - b))
})
