<script setup lang="ts">
/** xterm.js on the VM's serial console. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import ConsoleFrame from './ConsoleFrame.vue'
import { mayTakeFocus, useConsole } from './useConsole'

const props = withDefaults(defineProps<{ namespace: string; name: string; standalone?: boolean }>(), { standalone: false })

const host = ref<HTMLElement | null>(null)
let term: Terminal
let resize: ResizeObserver
let socket: WebSocket | null = null

// Before `useConsole`, which connects once this is mounted.
onMounted(() => {
  term = new Terminal({
    cursorBlink: true,
    fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
    fontSize: 13,
    theme: { background: '#121417', foreground: '#e3e7ec', cursor: '#f28a1f' },
    scrollback: 5000,
    // The letters are drawn for the eye; this has them read out too.
    screenReaderMode: true,
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(host.value!)
  term.textarea!.setAttribute('aria-label', `Serial console of ${props.name}. Shift+F6 leaves it.`)
  fit.fit()
  const encoder = new TextEncoder()
  term.onData((data) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(encoder.encode(data))
  })
  resize = new ResizeObserver(() => fit.fit())
  resize.observe(host.value!)
})

const { status, message, connect, connected } = useConsole(props, {
  kind: 'serial',
  attach(next) {
    socket = next
    next.onopen = () => {
      connected()
      remark(`Connected to ${props.namespace}/${props.name}. Press Enter if there is no prompt.`)
      if (mayTakeFocus()) term.focus()
    }
    next.onmessage = ({ data }) => {
      if (socket === next) term.write(new Uint8Array(data as ArrayBuffer))
    }
  },
  detach: () => void (socket = null),
})

/** A line of ours between the guest's. */
const remark = (text: string) => term.writeln(`\r\n\x1b[38;2;154;163;173m[${text}]\x1b[0m`)
watch(message, (text) => text && remark(text))

onBeforeUnmount(() => {
  resize.disconnect()
  term.dispose()
})
</script>

<template>
  <ConsoleFrame kind="serial" tool="xterm.js serial" :namespace="namespace" :name="name" :status="status" :message="message" :standalone="standalone" @connect="connect">
    <div ref="host" class="absolute inset-0 overflow-hidden border-2 border-transparent p-1 focus-within:border-accent" />
  </ConsoleFrame>
</template>
