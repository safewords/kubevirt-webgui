import { expect, it } from 'vitest'
import { startApp } from '@/test/app'
import { dialogState } from '@/services/dialogs'
import { setupProxmoxImport } from './index'
import ProxmoxImportWizard from './ProxmoxImportWizard.vue'

it('opens the import from the Create menu', async () => {
  await startApp()
  const items: any[] = []
  setupProxmoxImport({ createItem: (item: any) => items.push(item) } as any)
  items[0].run()
  expect([items[0].title, dialogState.stack[0].component]).toEqual(['Import from Proxmox', ProxmoxImportWizard])
})
