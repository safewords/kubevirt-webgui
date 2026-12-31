/** The connection of a console: a ticket for it, one socket, and nothing left when it closes. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { errorMessage, gateway } from '@/api/gateway'
import { vmApi } from '@/api/k8s'

export type ConsoleStatus = 'connecting' | 'connected' | 'disconnected' | 'error'

/** What the server gives as its reason when the VM's end closed. Anything else is a refusal. */
const CLOSED = 'console closed'

export interface ConsoleOptions {
  kind: 'vnc' | 'serial'
  /** Put a new socket to use, before it opens. */
  attach: (socket: WebSocket) => void
  /** Let go of the last one, just before it is closed. */
  detach?: () => void
}

export function useConsole(target: { namespace: string; name: string }, { kind, attach, detach }: ConsoleOptions) {
  const status = ref<ConsoleStatus>('connecting')
  const message = ref('')
  let socket: WebSocket | null = null
  // Whatever still arrives for an earlier attempt is none of this one's business.
  let attempt = 0

  function disconnect() {
    attempt++
    detach?.()
    socket?.close()
    socket = null
  }

  function ended(how: 'disconnected' | 'error', why: string) {
    disconnect()
    status.value = how
    message.value = why
  }

  async function connect() {
    disconnect()
    const mine = attempt
    status.value = 'connecting'
    message.value = ''
    try {
      const { path } = await vmApi.consoleTicket(target.namespace, target.name, kind)
      if (mine !== attempt) return
      const next = new WebSocket(gateway.url(path))
      next.binaryType = 'arraybuffer'
      next.addEventListener('close', ({ code, reason }) => {
        if (mine !== attempt) return
        if (code !== 1000) ended('error', 'The connection to the console was lost.')
        else if (reason && reason !== CLOSED) ended('error', `The console did not open: ${reason}`)
        else ended('disconnected', 'The console closed. The VM may have stopped, or someone else opened its console.')
      })
      socket = next
      attach(next)
    } catch (e) {
      if (mine === attempt) ended('error', `The console did not open: ${errorMessage(e)}`)
    }
  }

  onMounted(connect)
  watch(() => [target.namespace, target.name], connect)
  onBeforeUnmount(disconnect)

  return {
    status,
    message,
    connect,
    /** It is ready for use. */
    connected: () => void (status.value = 'connected'),
    /** Give up on it, for this reason. */
    failed: (why: string) => ended('error', why),
  }
}

/** A console that connects takes the keyboard, but not from someone who is typing or answering a dialog. */
export const mayTakeFocus = () => !document.activeElement!.closest('input, textarea, select, [contenteditable], dialog')
