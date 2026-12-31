/** For the unit tests: what jsdom lacks, and a server instead of a network. */
import { vi } from 'vitest'
import '../../.storybook/kit/mockApi.js'
import '../../.storybook/kit/mockSocket.js'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), { matches: false, media: query }))
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false
}
// jsdom draws nothing, and says so on every try.
HTMLCanvasElement.prototype.getContext = () => null
