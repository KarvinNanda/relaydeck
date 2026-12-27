<script setup lang="ts">
// The list behind "Stop agents" on a room: pick agents of one workspace and
// stop them together. It uses the same request as the Stop button of a
// terminal, once per agent.
//
// force=true throws away what the user typed, so it is only sent for an agent
// the user was asked about, and only while that agent has not changed since
// (see asks).
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { api, ApiError, DRAFT_ERROR, NOT_RUNNING_ERROR } from '../api'
import type { RoomTheme } from '../office/draw/furniture'
import { shownStatus } from '../office/status'
import { store } from '../stores/state'
import Icon from './Icon.vue'
import { statusInfo } from './StatusBadge.vue'
import WorkspaceShape from './WorkspaceShape.vue'

const props = defineProps<{
  ws: string
  theme: RoomTheme
  at: { x: number; y: number } | null // left top corner in the office; null: a sheet at the bottom (phone)
  opener: HTMLElement | null // its button: a click there is not a click outside
  words: Record<string, string> // the word for each status
}>()
const emit = defineEmits<{ close: []; stopped: [count: number] }>()

const folders = computed(() => store.state.data?.workspaces.find((w) => w.name === props.ws)?.folders ?? [])
const live = computed(() => folders.value.filter((f) => f.status !== 'stopped'))
const picked = reactive(new Set<string>())
const asks = reactive(new Set<string>()) // refused because of a draft; the next click may discard it
const errors = reactive(new Map<string, string>())
const sending = ref(false)

// What the user agreed to belongs to the agent as it was then. A resumed agent
// keeps its session id and a status event carries none, so every change of
// status or session counts, and a lost connection too: it can hide a restart.
// Sync, because several changes can arrive before the next render.
const changed = new Set<string>() // since the requests were sent
watch(
  () => new Map(folders.value.map((f) => [f.name, `${f.status}\n${f.session_id ?? ''}\n${store.state.connection}`])),
  (now, was) => {
    for (const name of new Set([...now.keys(), ...was.keys()])) {
      if (now.get(name) === was.get(name)) continue
      changed.add(name)
      asks.delete(name)
      errors.delete(name)
      if (!live.value.some((f) => f.name === name)) picked.delete(name)
    }
  },
  { flush: 'sync' },
)

const every = computed(() => live.value.length > 0 && picked.size === live.value.length)
function pickAll(): void {
  const on = !every.value
  picked.clear()
  asks.clear()
  if (on) for (const f of live.value) picked.add(f.name)
}
function pick(name: string): void {
  if (!picked.delete(name)) picked.add(name)
  asks.delete(name)
  errors.delete(name)
}

const label = computed(() => {
  if (sending.value) return 'Stopping...'
  if (asks.size > 0) return 'Stop anyway'
  return picked.size === 0 ? 'Stop agents' : `Stop ${picked.size} ${picked.size === 1 ? 'agent' : 'agents'}`
})
const question = computed(() => {
  const names = [...asks].join(', ')
  return asks.size === 1
    ? `${names} has an unsent draft. Stop anyway discards it.`
    : `${names} have unsent drafts. Stop anyway discards them.`
})

// The question takes the place of the button that was just clicked. The second
// half of a double click is not an answer to it.
const READ_MS = 500
let askedAt = 0

async function run(): Promise<void> {
  if (asks.size > 0 && performance.now() - askedAt < READ_MS) return
  const list = [...picked].map((name) => ({ name, force: asks.has(name) }))
  sending.value = true
  asks.clear()
  errors.clear()
  changed.clear()
  let count = 0
  await Promise.all(
    list.map(async ({ name, force }) => {
      const path = `/api/agents/${encodeURIComponent(props.ws)}/${encodeURIComponent(name)}/stop`
      try {
        await api('POST', force ? `${path}?force=true` : path)
        count++
        picked.delete(name)
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'Something went wrong. Try again.')
        if (err.status === 409 && err.message === NOT_RUNNING_ERROR) picked.delete(name)
        else if (err.status !== 409 || err.message !== DRAFT_ERROR) errors.set(name, err.message)
        else if (!changed.has(name)) asks.add(name)
      }
    }),
  )
  sending.value = false
  askedAt = performance.now()
  if (count > 0) emit('stopped', count)
  if (picked.size === 0) emit('close')
}

const box = ref<HTMLElement | null>(null)
const first = ref<HTMLInputElement | null>(null)

function leave(): void {
  if (!sending.value) emit('close')
}
function onOutside(ev: Event): void {
  const t = ev.target as Node
  if (!box.value?.contains(t) && !props.opener?.contains(t)) leave()
}
onMounted(() => {
  first.value?.focus()
  document.addEventListener('pointerdown', onOutside)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside))
// The controls are disabled while the requests run, so the focus waits on the
// dialog. It stays there when a question comes: a held Enter must not answer it.
watch(sending, async (on) => {
  if (on) return box.value?.focus()
  await nextTick()
  if (asks.size === 0) box.value?.querySelector<HTMLElement>('.go:enabled')?.focus()
})
// The row with the focus can go away, and Esc only works inside the dialog.
watch(live, () => {
  if (document.activeElement === document.body) box.value?.focus()
}, { flush: 'post' })

// The Office keeps the list open while requests run.
defineExpose({ sending })
</script>

<template>
  <div class="place" :class="{ sheet: !at }" :style="at ? { left: `min(${at.x}px, 100% - 348px)` } : undefined">
    <div v-if="at" class="above" :style="{ flexBasis: `${at.y - 8}px` }"></div>
    <div ref="box" class="stop-agents" role="dialog" aria-labelledby="stop-agents-title" tabindex="-1" @keydown.esc="leave">
      <h3 id="stop-agents-title">Stop agents in <WorkspaceShape :theme="theme" /><b>{{ ws }}</b></h3>
      <label class="row all">
        <input ref="first" type="checkbox" :checked="every" :indeterminate="picked.size > 0 && !every" :disabled="sending || live.length === 0" @change="pickAll">
        <span class="nm">Select all</span>
        <span class="n">{{ picked.size }} of {{ live.length }}</span>
      </label>
      <div class="rows">
        <label v-for="f in live" :key="f.name" class="row">
          <input type="checkbox" :checked="picked.has(f.name)" :disabled="sending" @change="pick(f.name)">
          <span class="nm">{{ f.name }}</span>
          <span class="st" :class="statusInfo(shownStatus(f)).cls"><Icon :name="statusInfo(shownStatus(f)).icon" />{{ words[shownStatus(f)] }}</span>
          <span v-if="errors.has(f.name)" class="why bad" role="alert">{{ errors.get(f.name) }}</span>
          <span v-else-if="f.status === 'busy' && picked.has(f.name)" class="why">Its current turn will be cut off.</span>
        </label>
      </div>
      <p v-if="folders.length > live.length" class="off">{{ folders.length - live.length }} already stopped</p>
      <p v-if="asks.size > 0" class="ask" role="alert">{{ question }}</p>
      <div class="acts">
        <button class="btn cancel" type="button" :disabled="sending" @click="leave">Cancel</button>
        <button class="btn go" type="button" :disabled="sending || picked.size === 0" @click="run">{{ label }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Under the sign. When the list needs more room, first the space above it
   shrinks, so it moves up, and then its rows scroll. */
.place { position: absolute; inset: 8px auto 8px 0; z-index: 4; display: flex; flex-direction: column; width: 340px; pointer-events: none; }
.above { flex: 0 1000000 auto; min-height: 0; }
.stop-agents {
  display: flex; flex-direction: column; min-height: 0; pointer-events: auto;
  border: 1px solid var(--border-strong); border-radius: var(--r); background: var(--surface); box-shadow: 0 14px 40px rgba(0, 0, 0, .6);
}
.stop-agents:focus { outline: none; }
h3 { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-5) var(--s-6) var(--s-4); font-weight: 400; }
h3 b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row {
  display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: center; gap: 0 var(--s-5);
  min-height: 34px; padding: var(--s-2) var(--s-6); cursor: pointer;
}
.row:hover { background: var(--muted); }
.row input { width: 16px; height: 16px; margin: 0; accent-color: var(--green); cursor: inherit; }
.all { flex: none; border-block: 1px solid var(--border); font-weight: 700; }
.all .n { font-weight: 400; color: var(--text-muted); }
.rows { min-height: 0; padding: 3px 0; overflow: auto; }
.nm { min-width: 0; overflow-wrap: anywhere; }
.st { display: flex; align-items: center; gap: 5px; }
.why { grid-column: 2 / 4; font-size: 12px; color: var(--amber); }
.why.bad { color: var(--red); }
.off { margin: 0; padding: var(--s-2) var(--s-6) var(--s-4); font-size: 12px; color: var(--text-muted); }
.ask {
  margin: 0 var(--s-6) var(--s-4); padding: var(--s-3) var(--s-4); border: 1px solid var(--amber-line); border-radius: var(--r-sm);
  background: var(--amber-tint); color: var(--amber); overflow-wrap: anywhere;
}
.acts { display: flex; flex: none; justify-content: flex-end; gap: var(--s-4); padding: var(--s-4) var(--s-6); border-top: 1px solid var(--border); }
.btn:disabled { opacity: .5; cursor: default; }
.go:enabled { background: var(--red); border-color: var(--red); color: var(--on-accent); font-weight: 700; }

.sheet { inset: 16px 0 0; width: auto; justify-content: flex-end; }
.sheet .stop-agents { border-width: 1px 0 0; border-radius: 10px 10px 0 0; }
.sheet .row { grid-template-columns: 22px minmax(0, 1fr) auto; min-height: 48px; padding-inline: var(--gutter-mobile); }
.sheet .row input { width: 20px; height: 20px; }
.sheet h3, .sheet .off, .sheet .acts { padding-inline: var(--gutter-mobile); }
.sheet .why, .sheet .off { font-size: 14px; }
.sheet .acts .btn { flex: 1; justify-content: center; }
</style>
