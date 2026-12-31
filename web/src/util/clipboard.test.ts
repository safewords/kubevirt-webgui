import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyText, readText } from './clipboard'
import { modalClosed, modalOpened } from '@/services/dialogs'


const secure = (value: boolean) => vi.stubGlobal('isSecureContext', value)
const clipboard = (value: Partial<Clipboard> | undefined) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true })

/** What the browser's old copy command would take: the text selected in a field that can have focus. */
let copied: string | null
let command: () => boolean
beforeEach(() => {
  copied = null
  command = () => {
    const field = document.activeElement as HTMLTextAreaElement
    copied = field.value?.slice(field.selectionStart, field.selectionEnd) ?? null
    return true
  }
  document.execCommand = vi.fn(() => command())
})
afterEach(() => {
  vi.unstubAllGlobals()
  clipboard(undefined)
  document.body.innerHTML = ''
})

describe('copyText', () => {
  it('uses the clipboard where the browser allows it', async () => {
    secure(true)
    const writeText = vi.fn().mockResolvedValue(undefined)
    clipboard({ writeText })
    expect(await copyText('token')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('token')
    expect(document.execCommand).not.toHaveBeenCalled()
  })
  it('falls back when the clipboard refuses', async () => {
    secure(true)
    clipboard({ writeText: vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError')) })
    expect(await copyText('token')).toBe(true)
    expect(copied).toBe('token')
  })
  it('works over plain HTTP, and leaves nothing behind', async () => {
    secure(false)
    expect(await copyText('one\ntwo')).toBe(true)
    expect(copied).toBe('one\ntwo')
    expect(document.querySelector('textarea')).toBeNull()
  })
  it('copies from inside the open dialog, where the rest of the page is inert, and gives focus back', async () => {
    secure(false)
    const dialog = document.body.appendChild(document.createElement('dialog'))
    const button = dialog.appendChild(document.createElement('button'))
    dialog.open = true
    button.focus()
    modalOpened(dialog)
    let within = false
    const select = command
    command = () => {
      within = dialog.contains(document.querySelector('textarea'))
      return select()
    }
    expect(await copyText('token')).toBe(true)
    modalClosed(dialog)
    expect(within).toBe(true)
    expect(document.activeElement).toBe(button)
  })
  it('says so when nothing works', async () => {
    secure(false)
    command = () => false
    expect(await copyText('token')).toBe(false)
    command = () => {
      throw new Error('gone')
    }
    expect(await copyText('token')).toBe(false)
    expect(document.querySelector('textarea')).toBeNull()
  })
})

describe('readText', () => {
  it('reads, or is null where it may not', async () => {
    secure(true)
    clipboard({ readText: vi.fn().mockResolvedValue('text') })
    expect(await readText()).toBe('text')
    clipboard({ readText: vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError')) })
    expect(await readText()).toBeNull()
    clipboard(undefined)
    expect(await readText()).toBeNull()
    secure(false)
    clipboard({ readText: vi.fn().mockResolvedValue('text') })
    expect(await readText()).toBeNull()
  })
})
