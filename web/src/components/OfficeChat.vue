<script setup lang="ts">
// The chats of the Office: one to four real terminals in one of three sizes.
// They never touch the panels of the Panels view.
import { computed, ref } from 'vue'
import type { RoomTheme } from '../office/draw/furniture'
import { folderKey } from '../stores/keys'
import type { PanelKey } from '../stores/panels'
import { prefs, type ChatSize } from '../stores/prefs'
import ChatPane from './ChatPane.vue'

const props = defineProps<{
  chats: (PanelKey & { theme: RoomTheme })[]
  focused: PanelKey | null
  size: ChatSize // the size it really has (see OfficeView)
  phone: boolean // always full, so there is nothing to choose
  sideFits: boolean
  width: number // of Side, in px
  max: number // how many fit now
  from: { x: number; y: number } // the person, seen from the middle of the office: the popup grows from there
}>()
const emit = defineEmits<{ close: [chat: PanelKey]; focus: [chat: PanelKey] }>()

const sizes: { id: ChatSize; label: string }[] = [
  { id: 'popup', label: 'Popup' },
  { id: 'side', label: 'Side' },
  { id: 'full', label: 'Full' },
]
// why says why a size cannot be chosen now.
function why(id: ChatSize): string | undefined {
  if (id === 'side' && !props.sideFits) return 'The window is too narrow for Side'
  if (id === 'popup' && props.chats.length > 1) return 'Popup shows one chat. Close the others first.'
  return undefined
}

const hint = computed(() => {
  const n = props.chats.length
  const text = `${n} ${n === 1 ? 'chat' : 'chats'}`
  if (props.size !== 'side') return text
  return n < props.max ? `${text}. Click a person to add one.` : `${text}, no room for more`
})

const isFocused = (c: PanelKey) => c.ws === props.focused?.ws && c.folder === props.focused.folder
const panes = ref<InstanceType<typeof ChatPane>[]>([])
defineExpose({
  // focus brings the keyboard to the chat in use.
  focus: () => panes.value.find((p) => p.$props.focused)?.focus(),
})
</script>

<template>
  <div v-if="size === 'popup'" class="scrim" aria-hidden="true" @click="emit('close', chats[0])"></div>
  <section
    class="chat"
    :class="[size, `n${chats.length}`]"
    role="dialog"
    aria-label="Chats"
    :style="{ '--dx': `${from.x}px`, '--dy': `${from.y}px`, width: size === 'side' ? `${width}px` : undefined }"
  >
    <div v-if="!phone" class="bar">
      <span class="hint">{{ hint }}</span>
      <div class="seg" role="group" aria-label="Chat size">
        <button
          v-for="s in sizes"
          :key="s.id"
          type="button"
          :aria-pressed="s.id === size"
          :disabled="why(s.id) !== undefined"
          :title="why(s.id)"
          @click="prefs.chatSize = s.id"
        >
          {{ s.label }}
        </button>
      </div>
    </div>
    <div class="grid">
      <ChatPane
        v-for="c in chats"
        :key="folderKey(c.ws, c.folder)"
        ref="panes"
        :ws="c.ws"
        :folder="c.folder"
        :theme="c.theme"
        :focused="isFocused(c)"
        @close="emit('close', c)"
        @focus="emit('focus', c)"
      />
    </div>
  </section>
</template>

<style scoped>
.scrim { position: absolute; inset: 0; z-index: 4; background: rgba(6, 10, 26, .5); }
.chat {
  position: absolute; z-index: 5; display: flex; flex-direction: column; min-width: 0; min-height: 0;
  background: var(--surface); border: 1px solid var(--border-strong); overflow: hidden;
}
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
.side { right: 0; top: 0; bottom: 0; border-width: 0 0 0 1px; }
.full { inset: 0; border: 0; }

.grid { flex: 1; min-height: 0; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.n1 .grid :deep(.pane) { border: 0; border-radius: 0; }
.n2 .grid, .n3 .grid, .n4 .grid { gap: var(--s-2); padding: var(--s-2); background: var(--bg); }
.side.n2 .grid { grid-template-rows: repeat(2, minmax(0, 1fr)); }
.full.n2 .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.n3 .grid, .n4 .grid { grid-template: repeat(2, minmax(0, 1fr)) / repeat(2, minmax(0, 1fr)); }
.n3 .one:last-child { grid-column: 1 / 3; }
/* With several chats the one in use needs to stand out, and not by colour
   alone: a thicker frame and a lighter header. */
.chat:not(.n1) :deep(.pane.focus) { border-color: var(--green); box-shadow: 0 0 0 1px var(--green); }
.chat:not(.n1) :deep(.pane.focus .ph) { background: var(--muted); }
.chat:not(.n1) .bar { padding-left: calc(var(--s-5) + var(--s-2) + 1px); }

.bar {
  display: flex; align-items: center; gap: var(--s-6); padding: var(--s-2) var(--s-3) var(--s-2) var(--s-5);
  border-bottom: 1px solid var(--border); background: var(--bg);
}
.hint { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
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
