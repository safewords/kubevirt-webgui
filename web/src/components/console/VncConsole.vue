<script setup lang="ts">
/**
 * noVNC over the console proxy. The ticket is fetched over the gateway, then
 * redeemed once by the byte socket — the Proxmox vncproxy/vncwebsocket dance.
 */
import { computed, ref } from 'vue'
import RFB from '@novnc/novnc'
import { faKeyboard, faPlug, faClipboard, faArrowsLeftRight, faCompress } from '@fortawesome/free-solid-svg-icons'
import DropdownMenu, { type MenuItem } from '@/components/ui/DropdownMenu.vue'
import { ask } from '@/services/dialogs'
import { readText } from '@/util/clipboard'
import { keysymsFor } from '@/util/keysyms'
import ConsoleFrame from './ConsoleFrame.vue'
import { mayTakeFocus, useConsole } from './useConsole'

const props = withDefaults(defineProps<{ namespace: string; name: string; standalone?: boolean }>(), { standalone: false })

const screen = ref<HTMLElement | null>(null)
const scale = ref(true)
const note = ref('')
let rfb: RFB | null = null

const { status, message, connect, connected, failed } = useConsole(props, { kind: 'vnc', attach, detach })
const isConnected = computed(() => status.value === 'connected')

function attach(socket: WebSocket) {
  const mine = new RFB(screen.value!, socket, { shared: true })
  rfb = mine
  mine.scaleViewport = scale.value
  mine.resizeSession = false
  mine.background = 'rgb(18, 20, 23)'
  mine.focusOnClick = true
  mine.addEventListener('connect', () => {
    connected()
    const canvas = screen.value!.querySelector('canvas')!
    canvas.tabIndex = 0
    canvas.setAttribute('role', 'application')
    canvas.setAttribute('aria-label', `Screen of ${props.name}. Shift+F6 leaves it.`)
    canvas.addEventListener('blur', () => releaseModifiers(canvas))
    if (mayTakeFocus()) mine.focus()
  })
  /** It gave up by itself. When it was the connection that ended, `useConsole` knows why. */
  const givesUp = (why: string) => {
    if (rfb !== mine) return
    rfb = null
    if (socket.readyState !== WebSocket.CLOSED) failed(why)
  }
  mine.addEventListener('securityfailure', (event) => givesUp(`The VM refused the connection: ${(event as CustomEvent<{ reason?: string }>).detail.reason ?? 'no reason given'}`))
  mine.addEventListener('disconnect', () => givesUp('The VM sent something that noVNC does not understand.'))
}

function detach() {
  const mine = rfb
  rfb = null
  mine?.disconnect()
}

/** Someone who leaves with a key held down lets go of it elsewhere, and the guest would think it still held. */
function releaseModifiers(canvas: HTMLElement) {
  for (const code of ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']) canvas.dispatchEvent(new KeyboardEvent('keyup', { code }))
}

function toggleScale() {
  scale.value = !scale.value
  if (rfb) rfb.scaleViewport = scale.value
}

async function paste() {
  note.value = ''
  // Over plain HTTP the clipboard is off limits; ask for the text instead.
  const text = (await readText()) ?? (await ask({ title: 'Paste into the VM', label: 'Text to type into the VM', confirmText: 'Type it', multiline: true }))
  if (text === undefined) return
  if (!text) note.value = 'There is no text on the clipboard.'
  else if (!rfb) note.value = 'The text was not typed: the console is no longer connected.'
  else {
    // Type it: guests rarely run a clipboard agent, but they always read keys.
    for (const keysym of keysymsFor(text)) rfb.sendKey(keysym, null)
    rfb.focus()
  }
}

const keys: MenuItem[] = [
  { id: 'cad', title: 'Ctrl+Alt+Del', run: () => rfb!.sendCtrlAltDel() },
  { id: 'caf1', title: 'Ctrl+Alt+F1', run: () => combo([0xffe3, 0xffe9, 0xffbe]) },
  { id: 'caf2', title: 'Ctrl+Alt+F2', run: () => combo([0xffe3, 0xffe9, 0xffbf]) },
  { id: 'caf7', title: 'Ctrl+Alt+F7', run: () => combo([0xffe3, 0xffe9, 0xffc4]) },
  { id: 'cabs', title: 'Ctrl+Alt+Backspace', run: () => combo([0xffe3, 0xffe9, 0xff08]) },
  { id: 'tab', title: 'Alt+Tab', run: () => combo([0xffe9, 0xff09]) },
  { id: 'win', title: 'Super (Windows key)', run: () => combo([0xffeb]) },
  { id: 'esc', title: 'Escape', run: () => combo([0xff1b]) },
]

function combo(keysyms: number[]) {
  for (const k of keysyms) rfb!.sendKey(k, null, true)
  for (const k of [...keysyms].reverse()) rfb!.sendKey(k, null, false)
}
</script>

<template>
  <ConsoleFrame v-model:note="note" kind="vnc" tool="noVNC" :namespace="namespace" :name="name" :status="status" :standalone="standalone" @connect="connect">
    <template #tools>
      <DropdownMenu :items="keys" :icon="faKeyboard" title="Keys" :disabled="!isConnected" button-class="btn-sm" />
      <button class="btn btn-sm" :disabled="!isConnected" title="Type the text on the clipboard into the VM" @click="paste"><Fa :icon="faClipboard" /> Paste</button>
      <button class="btn btn-sm" @click="toggleScale"><Fa :icon="scale ? faArrowsLeftRight : faCompress" /> {{ scale ? 'Actual size' : 'Fit to window' }}</button>
    </template>
    <div ref="screen" class="absolute inset-0 border-2 border-transparent focus-within:border-accent" />
    <div v-if="!isConnected" class="absolute inset-0 flex items-center justify-center p-4">
      <div class="max-w-md text-center text-[#e3e7ec]">
        <div v-if="status === 'connecting'" class="animate-pulse">Connecting to {{ namespace }}/{{ name }}…</div>
        <template v-else>
          <div class="mb-3 break-words" role="alert">{{ message }}</div>
          <button class="btn btn-primary" @click="connect"><Fa :icon="faPlug" /> Connect</button>
        </template>
      </div>
    </div>
  </ConsoleFrame>
</template>
