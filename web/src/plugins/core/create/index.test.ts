import { expect, it } from 'vitest'
import { startApp } from '@/test/app'
import { dialogState } from '@/services/dialogs'
import { setupCreate } from './index'
import { imageNamespace } from './helpers'
import CreateDiskDialog from './CreateDiskDialog.vue'
import CreateVmWizard from './CreateVmWizard.vue'

it('offers what can be made, and opens the right form for it', async () => {
  await startApp()
  imageNamespace.value = 'images'
  const items: any[] = []
  const panels: any[] = []
  setupCreate({ createItem: (item: any) => items.push(item), panel: (panel: any) => panels.push(panel) } as any)
  items.forEach((item) => item.run())
  expect(items.map((item, i) => [item.title, dialogState.stack[i].component, dialogState.stack[i].props])).toEqual([
    ['Create VM', CreateVmWizard, {}],
    ['Create Disk', CreateDiskDialog, {}],
    ['Upload image', CreateDiskDialog, { source: 'upload', imageType: null, namespace: 'images' }],
    ['Download image from URL', CreateDiskDialog, { source: 'http', imageType: null, namespace: 'images' }],
  ])
  expect(panels.map((panel) => panel.title)).toEqual(['Images'])
})
