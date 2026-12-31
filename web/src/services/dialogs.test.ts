import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ask, closeDialog, confirm, dialogState, dismissToast, holdToast, modalClosed, modalOpened, openDialog, openTaskLog, registerConfirmComponent, registerPromptComponent, registerTaskLogOpener, run, toast, toastState, topModal } from './dialogs'

const A = { name: 'A' }
const toasts = () => toastState.toasts.map((t) => [t.kind, t.title, t.message, t.taskId])

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  toastState.toasts.map((t) => t.id).forEach(dismissToast)
  dialogState.stack = []
  vi.useRealTimers()
})

describe('dialogs', () => {
  it('give back what they were closed with, one on top of the other', async () => {
    const below = openDialog(A, { name: 'web-1' })
    const above = openDialog(A)
    const [first, second] = dialogState.stack.map((d) => d.id)
    expect(dialogState.stack[0].props).toEqual({ name: 'web-1' })
    closeDialog(second, 'done')
    closeDialog(second, 'again')
    expect(await above).toBe('done')
    closeDialog(first)
    expect(await below).toBeUndefined()
    expect(dialogState.stack).toEqual([])
  })

  it('ask for a yes, or for a text', async () => {
    registerConfirmComponent(A)
    registerPromptComponent(A)
    const no = confirm({ title: 'Stop web-1?', message: 'It is switched off.' })
    closeDialog(dialogState.stack[0].id)
    expect(await no).toBe(false)
    const yes = confirm({ title: 'Stop web-1?', message: 'It is switched off.' })
    closeDialog(dialogState.stack[0].id, { options: {} })
    expect(await yes).toEqual({ options: {} })
    const text = ask({ title: 'Rename', label: 'Name', confirmText: 'Rename' })
    expect(dialogState.stack[0].props.label).toBe('Name')
    closeDialog(dialogState.stack[0].id, 'web-2')
    expect(await text).toBe('web-2')
  })

  it('know which one is on top', () => {
    const [below, above] = [document.createElement('dialog'), document.createElement('dialog')]
    expect(topModal.value).toBeNull()
    modalOpened(below)
    modalOpened(above)
    modalClosed(below)
    expect(topModal.value).toBe(above)
    modalClosed(above)
    expect(topModal.value).toBeNull()
  })
})

describe('messages', () => {
  it('go by themselves, an error later', async () => {
    toast('success', 'Started')
    toast('error', 'Failed', 'no room')
    await vi.advanceTimersByTimeAsync(4500)
    expect(toasts()).toEqual([['error', 'Failed', 'no room', undefined]])
    await vi.advanceTimersByTimeAsync(4500)
    expect(toasts()).toEqual([])
  })

  it('stay while someone points at them or has focus in them', async () => {
    toast('info', 'Started')
    const { id } = toastState.toasts[0]
    await vi.advanceTimersByTimeAsync(4000)
    holdToast(id, true)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(toasts()).toHaveLength(1)
    holdToast(id, false)
    await vi.advanceTimersByTimeAsync(4499)
    expect(toasts()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(toasts()).toEqual([])
    holdToast(id, true)
    dismissToast(id)
  })
})

describe('an action', () => {
  it('says how it went', async () => {
    expect(await run('Save', async () => 'saved')).toBe('saved')
    expect(await run('Save', async () => 'saved', { quiet: true })).toBe('saved')
    expect(await run('Delete', () => Promise.reject(new Error('you may not')))).toBeUndefined()
    expect(toasts()).toEqual([['success', 'Save', undefined, undefined], ['error', 'Delete', 'you may not', undefined]])
  })

  it('that became a task links to it, or opens its log', async () => {
    const start = async () => ({ task: 't1' })
    await run('Start', start, { openLog: true })
    const opened = vi.fn()
    registerTaskLogOpener(opened)
    await run('Start', start)
    await run('Start', start, { quiet: true })
    expect(toasts()).toEqual([['info', 'Start', 'Task started', 't1']])
    await run('Start', start, { openLog: true })
    openTaskLog('t2')
    expect(opened.mock.calls).toEqual([['t1'], ['t2']])
  })

  it('that link to a task stay as long as an error, so that the link can be reached', async () => {
    await run('Start web-1', async () => ({ task: 'UPID:1' }))
    await vi.advanceTimersByTimeAsync(8900)
    expect(toasts()).toEqual([['info', 'Start web-1', 'Task started', 'UPID:1']])
    await vi.advanceTimersByTimeAsync(200)
    expect(toasts()).toEqual([])
  })
})
