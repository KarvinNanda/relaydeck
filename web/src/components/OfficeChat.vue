<script setup lang="ts">
// The chat window of the Office: the real terminal of one agent, in one of
// three sizes. It never touches the panels of the Panels view.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { store } from '../stores/state'
import { prefs, type ChatSize } from '../stores/prefs'
import type { RoomTheme } from '../office/draw/furniture'
import TerminalPanel from './TerminalPanel.vue'
import WorkspaceShape from './WorkspaceShape.vue'

const props = defineProps<{
  ws: string
  folder: string
  theme: RoomTheme // of the workspace
  size: ChatSize // the size it really has (see OfficeView)
  phone: boolean // always full, so there is nothing to choose
  sideFits: boolean
  from: { x: number; y: number } // the person, seen from the middle of the office: the popup grows from there
}>()
const emit = defineEmits<{ close: [] }>()

const box = ref<HTMLElement | null>(null)

const stopped = computed(() => {
  const f = store.state.data?.workspaces.find((w) => w.name === props.ws)?.folders.find((x) => x.name === props.folder)
  return !f || f.status === 'stopped'
})

const sizes: { id: ChatSize; label: string }[] = [
  { id: 'popup', label: 'Popup' },
  { id: 'side', label: 'Side' },
  { id: 'full', label: 'Full' },
]

// A stopped agent has no terminal to type in, so the keyboard goes to the
// first choice (Resume session or New session). A running terminal takes the
// focus by itself (TerminalPanel).
async function focusChoice(): Promise<void> {
  await nextTick()
  const a = document.activeElement
  // The Stop button that was just clicked is disabled now, and the browser
  // takes the focus away from it a moment later.
  const alive = a && a !== document.body && !a.matches(':disabled') && box.value?.contains(a)
  if (!stopped.value || alive) return
  // The choices are disabled until the stop request is answered. Until then the
  // window itself keeps the keyboard, so Esc and Tab work.
  const choice = box.value?.querySelector<HTMLElement>('.stopped .btn-primary:enabled')
  ;(choice ?? box.value)?.focus()
}
onMounted(focusChoice)
watch(stopped, focusChoice, { flush: 'post' })

// Esc interrupts a live agent, so it closes only the chat of a stopped one,
// and not while Esc still has something smaller to close.
function onEsc(): void {
  if (!stopped.value || box.value?.querySelector('.pop-wrap, .link-ask')) return
  emit('close')
}
</script>

<template>
  <div v-if="size === 'popup'" class="scrim" aria-hidden="true" @click="emit('close')"></div>
  <section
    ref="box"
    class="chat"
    :class="size"
    role="dialog"
    tabindex="-1"
    :aria-label="`Chat with ${folder} in ${ws}`"
    :style="{ '--dx': `${from.x}px`, '--dy': `${from.y}px` }"
    @keydown.esc="onEsc"
  >
    <div v-if="!phone" class="bar">
      <WorkspaceShape :theme="theme" />
      <span class="where">{{ ws }} / {{ folder }}</span>
      <div class="seg" role="group" aria-label="Chat size">
        <button
          v-for="s in sizes"
          :key="s.id"
          type="button"
          :aria-pressed="s.id === size"
          :disabled="s.id === 'side' && !sideFits"
          :title="s.id === 'side' && !sideFits ? 'The window is too narrow for Side' : undefined"
          @click="prefs.chatSize = s.id"
        >
          {{ s.label }}
        </button>
      </div>
    </div>
    <TerminalPanel
      :ws="ws"
      :folder="folder"
      focused
      :maximized="false"
      :can-maximize="false"
      :show-maximize="false"
      @close="emit('close')"
    />
  </section>
</template>

<style scoped>
.scrim { position: absolute; inset: 0; z-index: 4; background: rgba(6, 10, 26, .5); }
.chat {
  position: absolute; z-index: 5; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  background: var(--surface); border: 1px solid var(--border-strong); overflow: hidden;
}
.chat:focus { outline: none; }
.chat > .pane { border: 0; border-radius: 0; }
.popup {
  left: 50%; top: 50%; width: min(860px, 86%); height: min(560px, 76%); transform: translate(-50%, -50%);
  border-radius: 8px; box-shadow: 0 24px 70px rgba(0, 0, 0, .6);
  /* A clip, not a scale: the terminal measures its box while this runs. */
  animation: grow .18s ease-out;
}
@keyframes grow {
  from { clip-path: circle(20px at calc(50% + var(--dx)) calc(50% + var(--dy))); opacity: .4; }
  to { clip-path: circle(150% at 50% 50%); }
}
.side { right: 0; top: 0; bottom: 0; width: max(44%, 480px); border-width: 0 0 0 1px; }
.full { inset: 0; border: 0; }

.bar {
  display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3) var(--s-2) var(--s-5);
  border-bottom: 1px solid var(--border); background: var(--bg);
}
.where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
.seg { display: flex; }
.seg button {
  height: 26px; padding: 0 var(--s-5); margin-left: -1px; border: 1px solid var(--border-strong);
  background: none; color: var(--text-muted); cursor: pointer;
}
.seg button:first-child { border-radius: var(--r) 0 0 var(--r); }
.seg button:last-child { border-radius: 0 var(--r) var(--r) 0; }
.seg button:hover:not(:disabled) { color: var(--text); }
.seg button[aria-pressed="true"] { background: var(--muted); color: var(--text); font-weight: 600; }
.seg button:disabled { opacity: .45; cursor: default; }
.seg button:focus-visible { position: relative; z-index: 1; }

@media (prefers-reduced-motion: reduce) {
  .popup { animation: none; }
}
</style>
