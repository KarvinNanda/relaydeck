<script setup lang="ts">
// One chat of the Office: the real terminal of an agent, with the name of its
// workspace, and the rules for the keyboard.
import { computed, nextTick, ref, watch } from 'vue'
import type { RoomTheme } from '../office/draw/furniture'
import { store } from '../stores/state'
import TerminalPanel from './TerminalPanel.vue'
import WorkspaceShape from './WorkspaceShape.vue'

const props = defineProps<{ ws: string; folder: string; theme: RoomTheme; focused: boolean }>()
const emit = defineEmits<{ close: []; focus: [] }>()

const box = ref<HTMLElement | null>(null)
const terminal = ref<InstanceType<typeof TerminalPanel> | null>(null)

const stopped = computed(() => {
  const f = store.state.data?.workspaces.find((w) => w.name === props.ws)?.folders.find((x) => x.name === props.folder)
  return !f || f.status === 'stopped'
})

// A stopped agent has no terminal to type in, so the keyboard goes to the
// first choice (Resume session or New session). A running terminal takes the
// focus by itself (TerminalPanel). Only the chat in use does this: an agent
// that stops in another one must not take the keyboard away.
async function focusChoice(): Promise<void> {
  await nextTick()
  if (!props.focused || !stopped.value) return
  const a = document.activeElement
  // The Stop button that was just clicked is disabled now, and the browser
  // takes the focus away from it a moment later.
  const alive = a && a !== document.body && !a.matches(':disabled') && box.value?.contains(a)
  if (alive) return
  // The choices are disabled until the stop request is answered. Until then the
  // window itself keeps the keyboard, so Esc and Tab work.
  const choice = box.value?.querySelector<HTMLElement>('.stopped .btn-primary:enabled')
  ;(choice ?? box.value)?.focus()
}
// The agent can stop at any moment, also while the user is in the stop list or
// in the Messages drawer. Then the keyboard stays there. Only a focus that got
// lost with the terminal is moved. Opening a chat calls focus() below.
watch([stopped, () => props.focused], () => {
  const a = document.activeElement
  if (!a || a === document.body || a.matches(':disabled') || box.value?.contains(a)) void focusChoice()
}, { flush: 'post' })

// Esc interrupts a live agent, so it closes only the chat of a stopped one,
// and not while Esc still has something smaller to close.
function onEsc(): void {
  if (!stopped.value || box.value?.querySelector('.pop-wrap, .link-ask')) return
  emit('close')
}

// focus brings the keyboard back, also when this was the chat in use already.
function focus(): void {
  if (stopped.value) void focusChoice()
  else terminal.value?.focus()
}
defineExpose({ focus })
</script>

<template>
  <section ref="box" class="one" role="group" tabindex="-1" :aria-label="`Chat with ${folder} in ${ws}`" @keydown.esc="onEsc">
    <TerminalPanel
      ref="terminal"
      :ws="ws"
      :folder="folder"
      :focused="focused"
      :maximized="false"
      :can-maximize="false"
      :show-maximize="false"
      @close="emit('close')"
      @focus="emit('focus')"
    >
      <template #where>
        <span class="whose" :title="`Workspace ${ws}`"><WorkspaceShape :theme="theme" /><span>{{ ws }}</span></span>
      </template>
    </TerminalPanel>
  </section>
</template>

<style scoped>
/* a column: the panel fills it, also on a phone, where Panels gives it a fixed height */
.one { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.one:focus { outline: none; }
.whose { display: inline-flex; align-items: center; gap: 5px; min-width: 0; color: var(--text-muted); }
.whose > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (max-width: 767px) {
  /* next to the status, below the name and the buttons (see .ph-1 in TerminalPanel) */
  .whose { order: 2; }
}
</style>
