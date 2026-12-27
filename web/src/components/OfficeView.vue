<script setup lang="ts">
// The Office: every workspace is a room and every folder a person. This
// component joins the parts: the state goes into the world, the world is
// drawn on the canvas, and real buttons and headings lie over it. The label
// of a person comes from the state directly, so it is right even while the
// person still walks.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { store } from '../stores/state'
import { prefs, type ChatSize } from '../stores/prefs'
import { doneStore } from '../stores/done'
import { sender } from '../stores/messages'
import { folderKey } from '../stores/keys'
import { chatLimit, createChats, sideFits, sideWidth } from '../stores/chats'
import type { PanelKey } from '../stores/panels'
import { createCourier } from '../office/courier'
import { CHAR_W, MIN_SCALE, planOffice, splitName } from '../office/layout'
import { createLooks } from '../office/looks'
import { shownStatus, type Status } from '../office/status'
import { createWorld } from '../office/world'
import { LOUNGE, themeOf } from '../office/draw/furniture'
import { createPicture, type Picture } from '../office/draw/picture'
import AddFolderDialog from './AddFolderDialog.vue'
import AddWorkspaceForm from './AddWorkspaceForm.vue'
import Icon, { type IconName } from './Icon.vue'
import OfficeChat from './OfficeChat.vue'
import { statusInfo } from './StatusBadge.vue'
import StopAgents from './StopAgents.vue'
import WorkspaceShape from './WorkspaceShape.vue'

const PHONE = 768 // under this width the chat is always full
const TRUST_MS = 5000
const NOTICE_MS = 4000
const PANELS = 'Open Panels'

// ---- rooms and people, from the state ----

type Shown = Status | 'done'

interface FolderView {
  key: string
  name: string
  status: Status
  done: boolean
  look: number
  pending: number
}

const WORDS: Record<Shown, string> = {
  attention: 'needs you', done: 'done', busy: 'working', starting: 'starting', idle: 'idle', stopped: 'stopped',
}

function info(s: Shown): { word: string; icon: IconName; cls: string } {
  if (s === 'done') return { word: WORDS.done, icon: 'check', cls: 'c-done' }
  const { icon, cls } = statusInfo(s)
  return { word: WORDS[s], icon, cls }
}

function localStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
const looks = createLooks(localStore())
const looksVersion = ref(0)
watch(
  () => [store.state.data, store.state.connection] as const,
  ([data, connection]) => {
    if (!data) return
    looks.sync(data.workspaces, connection === 'connected')
    looksVersion.value++
  },
  { immediate: true, flush: 'sync' },
)

const rooms = computed(() => {
  void looksVersion.value
  return (store.state.data?.workspaces ?? []).map((ws) => ({
    name: ws.name,
    theme: themeOf(looks.room(ws.name)),
    awaiting: ws.folders.reduce((n, f) => n + f.awaiting_approval, 0),
    folders: ws.folders.map((f): FolderView => ({
      key: folderKey(ws.name, f.name),
      name: f.name,
      status: shownStatus(f),
      done: doneStore.has(ws.name, f.name),
      look: looks.folder(ws.name, f.name),
      pending: f.pending,
    })),
  }))
})

function shown(f: FolderView): Shown {
  return f.done && f.status === 'idle' ? 'done' : f.status
}

const counts = computed(() => {
  const all = rooms.value.flatMap((r) => r.folders.map(shown))
  const count = (...s: Shown[]) => all.filter((x) => s.includes(x)).length
  return [
    { ...info('attention'), n: count('attention') },
    { ...info('done'), n: count('done') },
    { ...info('busy'), n: count('busy', 'starting') }, // an agent that starts is on its way to work
    { ...info('idle'), n: count('idle') },
    { ...info('stopped'), n: count('stopped') },
  ]
})

// ---- layout ----

const area = ref<HTMLElement | null>(null)
const stage = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const areaW = ref(0)
const box = reactive({ w: 0, h: 0 })
const phone = computed(() => areaW.value > 0 && areaW.value < PHONE)

function measure(): void {
  areaW.value = area.value?.clientWidth ?? 0
  box.w = stage.value?.clientWidth ?? 0
  box.h = stage.value?.clientHeight ?? 0
}

// The plan is a new object only when a size or a name changed: the world
// takes a new plan as a reason to place everybody again.
const planKey = computed(() =>
  JSON.stringify([box.w, box.h, phone.value, rooms.value.map((r) => r.folders.map((f) => f.name))]),
)
const plan = computed(() => {
  const [w, h, isPhone, names] = JSON.parse(planKey.value) as [number, number, boolean, string[][]]
  return w < 50 || h < 50 ? null : planOffice(w, h, names, isPhone)
})
const tooMany = computed(() => plan.value !== null && (!plan.value.fits || plan.value.scale < MIN_SCALE))

// A person sits at a desk or in the lounge: the label fits in both places.
const labelW = computed(() => {
  const p = plan.value
  return (room: number) => (p ? Math.min(p.rooms[room].cells[0].w, p.rooms[p.rooms.length - 1].cells[0].w) : 0)
})
function lines(room: number, f: FolderView): string[] {
  const chars = Math.floor((labelW.value(room) - 9 - (f.pending > 0 ? 18 : 0)) / CHAR_W)
  return splitName(f.name, chars, (plan.value?.band ?? 0) > 25 ? 2 : 1)
}

function signStyle(i: number): Record<string, string> {
  const r = plan.value?.rooms[i]
  if (!r) return {}
  return { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.head - 2}px` }
}
// The name of the workspace needs the room more than the words on the buttons.
function signClass(w: number): Record<string, boolean> {
  return { narrow: phone.value || w < 300, slim: w < (phone.value ? 250 : 200), tiny: w < 150 }
}
function emptyStyle(i: number): Record<string, string> {
  const c = plan.value?.rooms[i]?.cells[0]
  return c ? { left: `${c.x - 70}px`, top: `${c.y - 52}px` } : {}
}

// ---- chats ----

const maxChats = computed(() => chatLimit(areaW.value, prefs.termFont, phone.value))
const chats = createChats(() => maxChats.value)
const chatBox = ref<InstanceType<typeof OfficeChat> | null>(null)
const from = ref({ x: 0, y: 0 }) // where the popup grows from
const openChats = computed(() => chats.panels.map((c) => ({ ...c, theme: themeOf(looks.room(c.ws)) })))
const chatKeys = computed(() => chats.panels.map((c) => folderKey(c.ws, c.folder)))
const chatSize = computed<ChatSize>(() => {
  if (phone.value) return 'full'
  return prefs.chatSize === 'side' && !sideFits(areaW.value) ? 'popup' : prefs.chatSize
})
const chatWidth = computed(() => sideWidth(areaW.value, chats.panels.length, prefs.termFont))
const beside = computed(() => chats.panels.length > 0 && chatSize.value === 'side')
const covered = computed(() => chats.panels.length > 0 && chatSize.value !== 'side')

watch(chatKeys, (keys) => doneStore.show('office', keys), { immediate: true, flush: 'sync' })
onBeforeUnmount(() => doneStore.show('office', []))

async function openChat(ws: string, f: FolderView): Promise<void> {
  const p = world.people.find((x) => x.key === f.key)
  from.value = p ? { x: p.x - box.w / 2, y: p.y - 40 - box.h / 2 } : { x: 0, y: 0 }
  const r = chats.openPanel(ws, f.name)
  if (!r.ok) return say(r.reason)
  store.ui.workspace = ws // the Messages drawer follows, like in the sidebar
  await nextTick()
  chatBox.value?.focus()
}

async function closeChat(c: PanelKey): Promise<void> {
  chats.closePanel(c.ws, c.folder)
  await nextTick()
  if (chats.panels.length > 0) chatBox.value?.focus()
  else buttons.get(folderKey(c.ws, c.folder))?.focus({ preventScroll: true })
}

// A note that says how many chats fit is wrong once that number changes.
watch(maxChats, () => say(''))

// Removed in another tab.
watch(rooms, (list) => chats.prune((ws, folder) => list.some((r) => r.name === ws && r.folders.some((f) => f.name === folder))))
// Only a narrower window closes chats. A larger font also lowers the limit,
// but a click on A+ must not close a terminal.
watch(areaW, (now, was) => {
  if (now > 0 && now < was) chats.trim(maxChats.value)
}, { flush: 'sync' })

// ---- stop agents of one workspace ----

const stopping = ref<string | null>(null) // the workspace whose list is open
const stopList = ref<InstanceType<typeof StopAgents> | null>(null)
const stopButtons = new Map<string, HTMLElement>()
const stopRoom = computed(() => {
  const i = rooms.value.findIndex((r) => r.name === stopping.value)
  const at = plan.value?.rooms[i]
  return i < 0 || !at ? null : { ...rooms.value[i], at: phone.value ? null : { x: at.x + 8, y: at.y + at.head + 4 } }
})
// Removed in another tab.
watch(stopRoom, (r) => {
  if (!r) stopping.value = null
})

const canStop = (r: { folders: FolderView[] }) => r.folders.some((f) => f.status !== 'stopped')
function toggleStop(r: { name: string; folders: FolderView[] }): void {
  if (stopList.value?.sending) return // its answers would be lost
  if (stopping.value === r.name) void closeStop()
  else if (canStop(r)) stopping.value = r.name
}
async function closeStop(): Promise<void> {
  const ws = stopping.value
  stopping.value = null
  await nextTick()
  if (ws) stopButtons.get(ws)?.focus({ preventScroll: true })
}

// say shows one line over the office for a moment, away from every control.
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function say(text: string): void {
  notice.value = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), NOTICE_MS)
}

// ---- workspace, folder and message controls ----

const addFolderTo = ref<string | null>(null)
const addingWs = ref(false)
const addWsBtn = ref<HTMLButtonElement | null>(null)
async function closeAddWs(): Promise<void> {
  addingWs.value = false
  await nextTick()
  addWsBtn.value?.focus()
}
function showMessages(ws: string): void {
  store.ui.workspace = ws
  store.ui.messagesOpen = true
}
const active = computed(() => store.activeWorkspace()?.name)

// A trust dialog has no event, it only comes with the state.
const mayAskTrust = computed(() =>
  (store.state.data?.workspaces ?? []).some((w) =>
    w.folders.some((f) => f.status === 'starting' || (f.screen === 'trust' && f.status !== 'stopped')),
  ),
)
let trustTimer: ReturnType<typeof setInterval> | undefined
watch(
  mayAskTrust,
  (on) => {
    clearInterval(trustTimer)
    trustTimer = on ? setInterval(() => void store.refresh(), TRUST_MS) : undefined
  },
  { immediate: true },
)

// ---- the picture ----

const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
const still = ref(motion?.matches ?? false)
const pageVisible = ref(document.visibilityState !== 'hidden')
const noCanvas = ref(false)
const offline = computed(() => store.state.connection === 'disconnected')
// Nobody sees the picture, or it would show an old state as if it were live.
const running = computed(
  () =>
    pageVisible.value && !offline.value && !tooMany.value && !noCanvas.value && plan.value !== null &&
    !(chats.panels.length > 0 && chatSize.value === 'full'),
)

let world = createWorld({ still: still.value })
let picture: Picture | null = null
let drawnPlan: unknown = null
let drawnLook = ''
let frameId = 0
let last: number | null = null
const buttons = new Map<string, HTMLElement>() // the button of each person
const bubbles = new Map<string, HTMLElement>()
function keep(map: Map<string, HTMLElement>, key: string, el: unknown): void {
  if (el instanceof HTMLElement) map.set(key, el)
  else map.delete(key)
}

// sync brings the new state into the world. When the picture was not running,
// people are placed directly: a tab that comes back shows the present, not a
// replay.
function sync(snap: boolean): void {
  const p = plan.value
  if (!p) return
  world.sync(rooms.value.map((r) => r.folders), p, snap || !running.value)
  if (!picture) return
  const look = JSON.stringify(rooms.value.map((r) => [r.theme.color, r.folders.length]))
  if (drawnPlan !== p || drawnLook !== look) {
    picture.resize(p, rooms.value.map((r) => ({ theme: r.theme, folders: r.folders.length })), world.seats, dpr())
    drawnPlan = p
    drawnLook = look
  }
  show(0)
  wake()
}
function dpr(): number {
  return Math.min(window.devicePixelRatio || 1, 2)
}

function show(dt: number): void {
  if (!picture || !world.plan) return
  picture.draw(world, dt, still.value)
  place()
}

// place moves the buttons and bubbles. They follow the people on every frame,
// so this does not go through Vue.
function place(): void {
  const p = world.plan!
  for (const q of world.people) {
    const el = buttons.get(q.key)
    if (el) {
      const walks = q.path.length > 0
      const cell = walks ? null : world.spotOf(q)
      const w = (cell ?? world.deskOf(q)).w
      const h = cell ? cell.y - cell.top : 80 * p.scale
      const x = cell ? cell.x : q.x
      // In the own room the sign says whose person it is.
      const mark = el.firstElementChild as HTMLElement
      const away = q.place === 'lounge'
      if (mark.hidden === away) mark.hidden = !away
      const css =
        `--band:${p.band}px;--mark:${Math.round(Math.max(13, Math.min(20, 16 * p.scale)))}px;z-index:${walks ? 0 : 1};width:${Math.round(w - 4)}px;height:${Math.round(h + p.band)}px;` +
        `padding-top:${Math.round(h + 5)}px;transform:translate(${Math.round(x - w / 2 + 2)}px,${Math.round(q.y - h)}px)`
      if (el.dataset.at !== css) {
        el.dataset.at = css
        el.style.cssText = css
      }
    }
    const b = bubbles.get(q.key)
    if (!b) continue
    const text = q.says?.text ?? ''
    if (b.textContent !== text) b.textContent = text // "from <folder>", as text
    b.hidden = text === ''
    if (text === '') continue
    const bw = b.offsetWidth
    const bx = Math.max(4, Math.min(p.width - bw - 4, q.x - bw / 2))
    b.style.transform = `translate(${Math.round(bx)}px,${Math.round(Math.max(2, q.y - 112 * p.scale - 22))}px)`
  }
}

// 30 frames per second are enough for people who sit or stroll. A capsule or
// somebody in a hurry gets 60.
function frame(now: number): void {
  frameId = 0
  const dt = last === null ? 0 : (now - last) / 1000
  if (last === null || dt >= 1 / (world.hurry ? 60 : 30) - 0.004) {
    last = now
    world.step(dt)
    if (still.value) place()
    else show(dt)
  }
  wake()
}

// wake asks for the next frame, if there is something to animate. A still
// picture only waits for its bubbles to go away.
function wake(): void {
  const wanted = running.value && picture !== null && (!still.value || world.people.some((p) => p.says))
  if (wanted && !frameId) frameId = requestAnimationFrame(frame)
  if (wanted) return
  cancelAnimationFrame(frameId)
  frameId = 0
  last = null
}

watch(
  [rooms, plan, () => store.state.connection, running],
  (_now, [, , wasConnection, wasRunning]) => sync(wasConnection === 'disconnected' || !wasRunning),
  { flush: 'post' },
)
watch(still, (on) => {
  world = createWorld({ still: on })
  drawnPlan = null
  sync(true)
})

const courier = createCourier()
const stopEvents = store.onEvent((e) => {
  if (e.type !== 'message') return
  const what = courier.handle(e.message)
  if (!running.value) return
  const to = folderKey(e.ws, e.message.to)
  // a message that waits for the user stops at the room, before the person
  if (what === 'fly') world.fly(folderKey(e.message.from_workspace, e.message.from), to, e.message.state === 'awaiting_approval')
  if (what === 'say') world.say(to, `from ${sender(e.message)}`)
  wake()
})

// ---- life cycle ----

let ro: ResizeObserver | null = null
const onMotion = () => (still.value = motion?.matches ?? false)
const onVisibility = () => (pageVisible.value = document.visibilityState !== 'hidden')

onMounted(() => {
  picture = canvas.value ? createPicture(canvas.value) : null
  noCanvas.value = picture === null
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(measure)
    ro.observe(area.value!)
    ro.observe(stage.value!)
  }
  motion?.addEventListener('change', onMotion)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  motion?.removeEventListener('change', onMotion)
  document.removeEventListener('visibilitychange', onVisibility)
  stopEvents()
  clearInterval(trustTimer)
  clearTimeout(noticeTimer)
  cancelAnimationFrame(frameId)
})
</script>

<template>
  <div ref="area" class="office" :class="{ off: offline }">
    <Teleport defer to="#layout-slot">
      <ul class="counts" aria-label="Agents">
        <li v-for="c in counts" :key="c.word" :class="{ zero: c.n === 0 }" :title="c.word">
          <Icon :name="c.icon" :class="c.cls" /><b>{{ c.n }}</b><span class="w">{{ c.word }}</span>
        </li>
      </ul>
      <div class="add-ws" @keydown.esc="closeAddWs">
        <button ref="addWsBtn" class="btn" type="button" :aria-expanded="addingWs" @click="addingWs = !addingWs">
          <Icon name="plus" /><Icon name="layers" class="phone-only" /><span class="lab">Workspace</span>
        </button>
        <div v-if="addingWs" class="pop"><AddWorkspaceForm @close="closeAddWs" /></div>
      </div>
    </Teleport>

    <div ref="stage" class="stage" :style="{ right: beside ? `${chatWidth}px` : undefined }">
      <canvas v-show="!tooMany" ref="canvas" aria-hidden="true"></canvas>

      <div v-if="tooMany || noCanvas" class="instead">
        <p>{{ noCanvas ? 'This browser cannot draw the office.' : 'Too many folders for the office on this screen.' }}</p>
        <button class="btn btn-primary" type="button" @click="prefs.view = 'panels'">{{ PANELS }}</button>
      </div>

      <div v-else-if="plan" class="over" :inert="covered || undefined">
        <section v-for="(r, i) in rooms" :key="r.name" :aria-label="`Workspace ${r.name}`">
          <div class="sign" :class="signClass(plan.rooms[i].w)" :style="signStyle(i)">
            <h2>
              <WorkspaceShape :theme="r.theme" />
              <button
                class="name"
                type="button"
                :aria-current="r.name === active ? 'true' : undefined"
                :title="`${r.name}: show its messages in the drawer`"
                @click="store.ui.workspace = r.name"
              >{{ r.name }}</button>
            </h2>
            <!-- not disabled: the focus comes back here after the last one is stopped -->
            <button
              v-if="r.folders.length > 0"
              :ref="(el) => keep(stopButtons, r.name, el)"
              class="stopb"
              type="button"
              aria-haspopup="dialog"
              :aria-expanded="stopping === r.name"
              :aria-disabled="canStop(r) ? undefined : 'true'"
              :aria-label="`Stop agents in ${r.name}`"
              :title="canStop(r) ? `Stop agents in ${r.name}` : 'All agents are stopped'"
              @click="toggleStop(r)"
            ><Icon name="stopsq" /><span class="short">Stop<span class="long"> agents</span></span></button>
            <button
              v-if="r.awaiting > 0"
              class="held"
              type="button"
              :aria-label="`${r.awaiting} awaiting approval in ${r.name}. Open messages`"
              :title="`${r.awaiting} awaiting approval`"
              @click="showMessages(r.name)"
            ><Icon name="shield" />{{ r.awaiting }}<span>to approve</span></button>
            <button class="plus" type="button" :aria-label="`Add folder to ${r.name}`" title="Add folder" @click="addFolderTo = r.name">
              <Icon name="plus" /><span>Folder</span>
            </button>
          </div>
          <button
            v-for="f in r.folders"
            :key="f.key"
            :ref="(el) => keep(buttons, f.key, el)"
            class="person"
            :class="[shown(f), { sel: chatKeys.includes(f.key) }]"
            type="button"
            :title="`${r.name} / ${f.name}: ${info(shown(f)).word}`"
            :aria-label="`${f.name} in ${r.name}, ${info(shown(f)).word}${f.pending > 0 ? `, ${f.pending} waiting` : ''}. ${chatKeys.includes(f.key) ? 'Go to' : 'Open'} chat`"
            @click="openChat(r.name, f)"
          >
            <span class="mark" hidden><WorkspaceShape :theme="r.theme" /></span>
            <span class="label">
              <Icon :name="info(shown(f)).icon" :class="info(shown(f)).cls" />
              <span class="lines"><span v-for="(l, k) in lines(i, f)" :key="k">{{ l }}</span></span>
              <b v-if="f.pending > 0">{{ f.pending }}</b>
            </span>
          </button>
          <div v-for="f in r.folders" :key="`says ${f.key}`" :ref="(el) => keep(bubbles, f.key, el)" class="bubble" aria-hidden="true" hidden></div>
          <button v-if="r.folders.length === 0" class="btn empty-room" type="button" :style="emptyStyle(i)" @click="addFolderTo = r.name">
            <Icon name="fplus" />Add folder
          </button>
        </section>
        <div class="sign lounge" :style="signStyle(rooms.length)">
          <h2 class="name" :style="{ color: LOUNGE.color }">Lounge</h2>
          <span v-if="plan.rooms[rooms.length].w > 430">idle: taking a break, stopped: asleep</span>
        </div>
        <div v-if="rooms.length === 0 && store.state.data" class="instead none">
          <p>No workspaces yet. Each one becomes a room here.</p>
          <button class="btn btn-primary" type="button" @click="addingWs = true"><Icon name="plus" />Workspace</button>
        </div>
      </div>
      <StopAgents
        ref="stopList"
        v-if="stopRoom"
        :key="stopRoom.name"
        :ws="stopRoom.name"
        :theme="stopRoom.theme"
        :at="stopRoom.at"
        :opener="stopButtons.get(stopRoom.name) ?? null"
        :words="WORDS"
        @stopped="(n) => say(`Stopped ${n} ${n === 1 ? 'agent' : 'agents'} in ${stopRoom!.name}.`)"
        @close="closeStop"
      />
      <p class="notice" role="status">{{ notice }}</p>
    </div>
    <p v-if="offline" class="offline" role="status"><Icon name="attn" />Disconnected. This is the last known state.</p>

    <OfficeChat
      v-if="openChats.length > 0"
      ref="chatBox"
      :chats="openChats"
      :focused="chats.focused"
      :size="chatSize"
      :phone="phone"
      :side-fits="sideFits(areaW)"
      :width="chatWidth"
      :max="maxChats"
      :from="from"
      @close="closeChat"
      @focus="(c) => chats.focusPanel(c.ws, c.folder)"
    />
    <AddFolderDialog v-if="addFolderTo" :ws="addFolderTo" @close="addFolderTo = null" />
  </div>
</template>

<style scoped>
.office { position: relative; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.stage { position: absolute; inset: 0; overflow: hidden; background: var(--bg); }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.off canvas { opacity: .4; }
/* the note takes its own line, so it covers no room sign */
.off .stage { top: 34px; }
.over { position: absolute; inset: 0; }

/* room signs */
.sign { position: absolute; display: flex; align-items: center; gap: var(--s-3); padding: 0 var(--s-2) 0 var(--s-2); }
.sign h2 { min-width: 0; display: flex; align-items: center; gap: var(--s-1); padding-left: var(--s-2); }
.sign .name {
  min-width: 0; padding: 0 var(--s-3); height: 24px; line-height: 24px; border: 0; border-radius: var(--r-sm); background: none;
  font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sign button { cursor: pointer; }
.sign button.name:hover { background: rgba(255, 255, 255, .12); }
.sign .name[aria-current] { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 4px; }
.sign.lounge { gap: var(--s-3); }
.sign.lounge span { color: #c9bfd6; white-space: nowrap; }
.held, .plus, .stopb {
  display: inline-flex; align-items: center; gap: var(--s-2); flex: none; height: 24px; padding: 0 var(--s-4);
  border: 0; border-radius: var(--r-sm); background: rgba(255, 255, 255, .1); color: var(--text);
}
.held { background: var(--amber); color: var(--on-accent); font-weight: 700; }
.plus { margin-left: auto; }
.plus:hover { background: rgba(255, 255, 255, .22); }
.stopb .i { color: var(--red); }
.stopb:hover { background: rgba(255, 255, 255, .22); }
.stopb[aria-disabled] { opacity: .45; cursor: default; }
.narrow .plus span, .narrow .held span, .narrow .long, .slim .short { display: none; }
.tiny .plus { display: none; } /* folders can also be added in Panels */

/* people: the button covers the place, its label sits under the feet */
.person {
  position: absolute; left: 0; top: 0; display: flex; align-items: flex-start; justify-content: center; padding: 0;
  border: 0; border-radius: var(--r); background: none; cursor: pointer;
}
.person:hover { background: rgba(255, 255, 255, .08); }
/* its chat is open: a frame too, because the tint is lost on a blue wall */
.person.sel { background: rgba(96, 165, 250, .18); box-shadow: inset 0 0 0 2px rgba(255, 255, 255, .6); }
.person:focus-visible { outline-offset: -2px; }
/* in the lounge: the shape of the own workspace, above the label */
.mark {
  position: absolute; left: 3px; bottom: calc(var(--band) + 5px); display: grid; place-items: center;
  width: var(--mark); height: var(--mark); border-radius: var(--r-sm); background: rgba(9, 13, 28, .82);
}
.mark .shape { width: 70%; height: 70%; }
.mark[hidden] { display: none; }
.label { display: flex; align-items: flex-start; gap: var(--s-2); padding: 0 3px; font-size: 12px; line-height: 15px; border-radius: var(--r-sm); }
.label .i { width: 11px; height: 11px; margin-top: 2px; }
.lines { display: grid; text-align: left; white-space: nowrap; }
.label b {
  min-width: 15px; padding: 0 var(--s-2); border-radius: 8px; background: var(--amber); color: var(--on-accent);
  font-size: 11px; text-align: center;
}
.person.stopped .lines { color: #b4bdce; }
.person.done .lines { color: var(--teal); }
.person.attention .label { background: var(--amber); color: var(--on-accent); font-weight: 700; }
.person.attention .label .i { color: var(--on-accent); }
.person.attention .label b { background: var(--on-accent); color: var(--amber); }
.c-done { color: var(--teal); }
.bubble {
  position: absolute; left: 0; top: 0; z-index: 3; padding: 1px 7px; border-radius: var(--r-sm); pointer-events: none;
  background: var(--text); color: var(--on-accent); font-size: 12px; white-space: nowrap;
}
.empty-room { position: absolute; width: 140px; justify-content: center; }

/* texts */
.notice {
  position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 5; width: max-content; max-width: calc(100% - 32px);
  margin: 0; padding: var(--s-4) var(--s-6); border: 1px solid var(--border-strong); border-radius: var(--r);
  background: var(--surface); box-shadow: 0 8px 24px rgba(0, 0, 0, .5); pointer-events: none;
}
.notice:empty { visibility: hidden; }
.instead {
  position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: var(--s-6);
  padding: var(--gutter-mobile); text-align: center;
}
.instead p { margin: 0; }
.instead.none { inset: 0 0 45%; }
.offline {
  position: absolute; inset: 0 0 auto; height: 34px; margin: 0; padding: 0 var(--s-5); font-size: 13px;
  display: flex; align-items: center; justify-content: center; gap: var(--s-3); white-space: nowrap;
  border-bottom: 1px solid var(--red-line); background: var(--surface); color: var(--red);
}

/* top bar */
.counts { display: flex; gap: var(--s-6); margin: 0; padding: 0; list-style: none; }
.counts li { display: flex; align-items: center; gap: var(--s-2); white-space: nowrap; }
.counts .w { color: var(--text-muted); }
.counts .zero { opacity: .6; }
.add-ws { position: relative; margin-left: var(--s-3); }
.pop {
  position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: 300px; padding: var(--s-6);
  border: 1px solid var(--border-strong); border-radius: var(--r); background: var(--surface); box-shadow: 0 12px 32px rgba(0, 0, 0, .5);
}

.phone-only { display: none; }

@media (max-width: 1239px) {
  .counts .w {
    position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
  }
}
@media (max-width: 767px) {
  .counts { flex: 1; justify-content: space-between; gap: var(--s-2); padding-right: var(--s-4); }
  .add-ws { margin: 0; }
  .add-ws > .btn { width: 52px; justify-content: center; gap: var(--s-1); padding: 0; }
  .phone-only { display: block; }
  /* the list is at the bottom of a phone */
  .notice { top: 8px; bottom: auto; }
  .tiny { gap: 0; padding: 0 var(--s-1); }
  .tiny .name { padding: 0 var(--s-1); }
  .add-ws .lab { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  /* placed from the edge of the screen, not from the small button */
  .add-ws { position: static; }
  .pop { right: var(--gutter-mobile); top: auto; margin-top: 6px; width: calc(100vw - 2 * var(--gutter-mobile)); }
  .sign .name, .held, .plus, .stopb { height: 42px; line-height: 42px; }
  .plus, .stopb { min-width: 44px; justify-content: center; }
}
</style>
