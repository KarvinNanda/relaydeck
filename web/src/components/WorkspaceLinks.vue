<script setup lang="ts">
// Which workspaces can message each other. The list shows every link, so one
// look tells what is open. A pair that is not listed is closed.
import { computed, nextTick, ref } from 'vue'
import { api, ApiError } from '../api'
import { useModal } from '../modal'
import { store } from '../stores/state'
import type { WorkspaceLink } from '../types'
import Icon from './Icon.vue'

const emit = defineEmits<{ close: [] }>()

const box = ref<HTMLElement | null>(null)
const closeBtn = ref<HTMLElement | null>(null)
const { trap } = useModal(box, () => closeBtn.value)

const links = computed(() => store.state.data?.links ?? [])
const names = computed(() => store.state.data?.workspaces.map((w) => w.name) ?? [])
const keyOf = (a: string, b: string) => [a, b].sort().join('/') // names have no slash
const linked = computed(() => new Set(links.value.map((l) => keyOf(l.a, l.b))))

// The first pair that is not linked yet, until the user picks another one.
const picked = ref<{ a: string; b: string } | null>(null)
const free = computed(() => {
  for (const a of names.value) for (const b of names.value) if (a < b && !linked.value.has(keyOf(a, b))) return { a, b }
  return null
})
const pair = computed(() => {
  const p = picked.value
  if (p && names.value.includes(p.a) && names.value.includes(p.b)) return p
  return free.value ?? { a: names.value[0] ?? '', b: names.value[1] ?? '' }
})
const problem = computed(() => {
  if (pair.value.a === pair.value.b) return 'Choose two different workspaces.'
  return linked.value.has(keyOf(pair.value.a, pair.value.b)) ? 'These two are already linked.' : ''
})

const busy = ref(false)
const error = ref('')
const sure = ref('') // the pair that waits for the second step of Allow

async function run(method: 'PUT' | 'DELETE', a: string, b: string, body?: { ask: boolean }): Promise<void> {
  const used = document.activeElement as HTMLElement | null
  busy.value = true
  error.value = ''
  try {
    await api(method, `/api/links/${encodeURIComponent(a)}/${encodeURIComponent(b)}`, body)
    await store.refresh()
    sure.value = ''
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Something went wrong. Try again.'
  } finally {
    busy.value = false
    await nextTick()
    // A browser takes the focus from a button that is disabled while the
    // request runs. It goes back, or to Close when that button is gone.
    const back = used && box.value?.contains(used) && !used.matches(':disabled') ? used : closeBtn.value
    back?.focus()
  }
}

async function link(): Promise<void> {
  const { a, b } = pair.value
  await run('PUT', a, b, { ask: true })
  if (!error.value) picked.value = null
}
function ask(l: WorkspaceLink): void {
  sure.value = ''
  if (!l.ask) void run('PUT', l.a, l.b, { ask: true })
}
function allow(l: WorkspaceLink): void {
  if (l.ask) sure.value = keyOf(l.a, l.b)
}
</script>

<template>
  <div class="scrim">
    <div ref="box" class="dlg" role="dialog" aria-modal="true" aria-labelledby="wl-title" @keydown.esc.stop="emit('close')" @keydown="trap">
      <div class="dlg-h">
        <h2 id="wl-title">Workspace links</h2>
        <button ref="closeBtn" class="ib close" type="button" aria-label="Close" title="Close" @click="emit('close')"><Icon name="x" /></button>
      </div>
      <div class="dlg-b">
        <p>Workspaces that can message each other. All others cannot.</p>
        <ul v-if="links.length > 0">
          <li v-for="l in links" :key="keyOf(l.a, l.b)">
            <span class="who">{{ l.a }} and {{ l.b }}</span>
            <span class="right">
              <span class="seg" role="group" :aria-label="`Messages between ${l.a} and ${l.b}`">
                <button class="ask" type="button" :aria-pressed="l.ask" :disabled="busy" @click="ask(l)">Ask me</button>
                <button class="allow" type="button" :aria-pressed="!l.ask" :disabled="busy" @click="allow(l)">Allow</button>
              </span>
              <button class="btn btn-danger" type="button" :disabled="busy" :aria-label="`Remove the link between ${l.a} and ${l.b}`" @click="run('DELETE', l.a, l.b)">Remove</button>
            </span>
            <div v-if="sure === keyOf(l.a, l.b)" class="sure" role="group" aria-label="Allow without asking?">
              <p>Agents in {{ l.a }} and {{ l.b }} can then message and start each other without asking you. A chain still stops for you at the third message.</p>
              <button class="btn btn-primary" type="button" :disabled="busy" @click="run('PUT', l.a, l.b, { ask: false })">Allow without asking</button>
              <button class="btn" type="button" @click="sure = ''">Cancel</button>
            </div>
          </li>
        </ul>
        <p v-else class="c-muted">No links yet.</p>

        <form v-if="names.length > 1" class="add" @submit.prevent="link">
          <select aria-label="First workspace" :value="pair.a" @change="picked = { a: ($event.target as HTMLSelectElement).value, b: pair.b }">
            <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
          </select>
          <span>and</span>
          <select aria-label="Second workspace" :value="pair.b" @change="picked = { a: pair.a, b: ($event.target as HTMLSelectElement).value }">
            <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
          </select>
          <button class="btn" :class="{ 'btn-primary': !sure }" type="submit" :disabled="busy || problem !== ''">Link, ask me</button>
          <p v-if="problem" class="c-muted hint">{{ problem }}</p>
        </form>
        <p v-else class="c-muted">Add a second workspace first.</p>
        <p class="c-muted">Ask me: every message waits for your approval. Remove also rejects the messages that nobody has read yet.</p>
        <p v-if="error" class="srv-err" role="alert"><Icon name="attn" />{{ error }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.scrim {
  position: fixed; inset: 0; z-index: 20;
  display: grid; place-items: center; padding: var(--s-8);
  background: color-mix(in srgb, var(--bg) 75%, transparent);
  overscroll-behavior: contain;
}
.dlg {
  width: min(560px, 100%); max-height: calc(100dvh - 32px); overflow-y: auto;
  background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--r);
}
.dlg-h {
  display: flex; align-items: center;
  padding: var(--s-2) var(--s-2) var(--s-2) var(--s-6); border-bottom: 1px solid var(--border);
}
.dlg-h h2 { font-weight: 700; font-size: var(--fs-lg); }
.dlg-h .close { margin-left: auto; }
.dlg-b { display: grid; gap: var(--s-5); padding: var(--s-6); }
.dlg-b p, ul { margin: 0; }
ul { list-style: none; padding: 0; }
li {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--s-3) var(--s-6);
  padding: var(--s-3) 0; border-top: 1px solid var(--border);
}
li:last-child { border-bottom: 1px solid var(--border); }
.who { overflow-wrap: anywhere; font-weight: 600; }
.right { display: flex; gap: var(--s-3); }
.seg { display: flex; border: 1px solid var(--border-strong); border-radius: var(--r); overflow: hidden; }
.seg button { min-height: calc(var(--control-h) - 2px); padding: 0 var(--s-5); border: 0; background: none; color: var(--text-muted); cursor: pointer; }
.seg button + button { border-left: 1px solid var(--border-strong); }
.seg button:focus-visible { outline-offset: -2px; }
.seg [aria-pressed="true"] { background: var(--muted-hover); font-weight: 700; }
.seg .ask[aria-pressed="true"] { color: var(--amber); }
.seg .allow[aria-pressed="true"] { color: var(--green); }
.sure {
  grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: var(--s-3);
  padding: var(--s-4) var(--s-5); border: 1px solid var(--amber-line); border-radius: var(--r); background: var(--amber-tint);
}
.sure p { flex-basis: 100%; }
.add { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-4); }
.add .hint { flex-basis: 100%; }
select {
  height: var(--control-h); min-width: 0; max-width: 170px; padding: 0 var(--s-4);
  background: var(--bg); border: 1px solid var(--border); border-radius: var(--r);
}
.btn:disabled { opacity: .6; cursor: default; }
.srv-err { display: flex; gap: var(--s-3); padding: var(--s-3) var(--s-4); border-radius: var(--r-sm); border: 1px solid var(--red-line); background: var(--red-tint); color: var(--red); overflow-wrap: anywhere; }

@media (max-width: 719px) {
  .scrim { padding: var(--gutter-mobile); align-items: start; }
  li { grid-template-columns: minmax(0, 1fr); }
  .seg { flex: 1; }
  .seg button { flex: 1; min-height: calc(var(--touch-h) - 2px); }
  select { flex: 1; max-width: none; height: var(--touch-h); font-size: 16px; }
  .add .btn, .sure .btn { flex-basis: 100%; justify-content: center; }
}
</style>
