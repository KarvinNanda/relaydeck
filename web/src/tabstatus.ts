// What the browser tab shows while the user is in another tab: a title like
// "1 needs you · 2 done · 3 busy · relaydeck" and the favicon with a dot.
// The counts cover every workspace, because from another tab none of them
// is visible.
//
// "done" is not a daemon status. It is an agent this tab saw busy while the
// page was hidden (or busy when it was hidden) that is idle now. It clears
// when the page is visible again, because then the user can see the panels.
import { watch } from 'vue'
import type { State } from './types'

export interface TabCounts {
  needs: number // status attention: the agent waits for the user
  done: number // finished while the page was hidden
  busy: number
}

const NAME = 'relaydeck'

// The order puts what needs the user first, so a cut-off title still shows it.
export function tabTitle(c: TabCounts | 'disconnected'): string {
  if (c === 'disconnected') return `disconnected · ${NAME}`
  const parts: string[] = []
  if (c.needs) parts.push(`${c.needs} needs you`)
  if (c.done) parts.push(`${c.done} done`)
  if (c.busy) parts.push(`${c.busy} busy`)
  return [...parts, NAME].join(' · ')
}

const GREEN = '#22C55E'
const AMBER = '#FBBF24'
const INK = '#0F172A'

// The same mark as web/public/favicon.svg: a green square with a prompt.
const MARK =
  `<rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="${GREEN}"/>` +
  `<path d="m7 9 3 3-3 3" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="M12.5 16h5" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`

// faviconHref is the plain icon file, or the mark with a dot: amber when an
// agent needs the user, green when agents are done. Busy alone has no dot.
// The dark ring is thick so the green dot still stands out on the green
// square at the real 16 px size.
export function faviconHref(c: TabCounts | 'disconnected'): string {
  if (c === 'disconnected' || (!c.needs && !c.done)) return '/favicon.svg'
  const color = c.needs ? AMBER : GREEN
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${MARK}` +
    `<circle cx="18" cy="18" r="6" fill="${INK}"/><circle cx="18" cy="18" r="3.8" fill="${color}"/></svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

// createTabTracker keeps the agents seen busy while the page was hidden.
// Seeing busy once is enough: an agent can pass through "starting" on its
// way to idle (/clear fires SessionEnd), and that must still count as done.
// A stopped agent is forgotten (a restart that ends idle did not finish its
// work), and so is a removed folder (the same name added again is new).
export function createTabTracker() {
  let ranHidden = new Set<string>()
  return {
    update(data: State, hidden: boolean): TabCounts {
      const next = new Set<string>()
      const c: TabCounts = { needs: 0, done: 0, busy: 0 }
      for (const ws of data.workspaces) {
        for (const f of ws.folders) {
          // A NUL cannot be in a workspace or folder name, so keys never clash.
          const key = `${ws.name}\u0000${f.name}`
          const ran = hidden && (ranHidden.has(key) || f.status === 'busy')
          if (ran && f.status !== 'stopped') next.add(key)
          if (f.status === 'busy') c.busy++
          else if (f.status === 'attention') c.needs++
          else if (f.status === 'idle' && ran) c.done++
        }
      }
      ranHidden = next
      return c
    },
  }
}

export interface TabSource {
  data(): State | null
  connected(): boolean
}

// tabSourceOf reads the app store. A refused token stops the store without
// touching its connection, so it counts as not connected here: the counts
// would never change again.
export function tabSourceOf(store: { state: { data: State | null; connection: string; unauthorized: boolean } }): TabSource {
  return {
    data: () => store.state.data,
    connected: () => store.state.connection === 'connected' && !store.state.unauthorized,
  }
}

// startTabStatus keeps the document title and the icon link in step with the
// state and the page visibility. It returns a stop function.
export function startTabStatus(src: TabSource, doc: Document = document): () => void {
  const tracker = createTabTracker()
  const apply = () => {
    const data = src.data()
    let counts: TabCounts | 'disconnected' = { needs: 0, done: 0, busy: 0 }
    // The tracker follows visibility also while disconnected: a user who
    // looked at the tab then must not see the same "done" after a reconnect.
    if (data) counts = tracker.update(data, doc.visibilityState === 'hidden')
    if (data && !src.connected()) counts = 'disconnected'
    const title = tabTitle(counts)
    if (doc.title !== title) doc.title = title
    let link = doc.head.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) {
      link = doc.createElement('link')
      link.rel = 'icon'
      doc.head.appendChild(link)
    }
    const href = faviconHref(counts)
    // Setting the same href again makes some browsers fetch the icon again.
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
  }
  // Only the statuses and the connection matter, so the watch follows a
  // small key, not the whole state.
  const stopWatch = watch(
    () => {
      const data = src.data()
      const statuses = data?.workspaces.map((w) => w.folders.map((f) => [w.name, f.name, f.status]))
      return JSON.stringify([src.connected(), statuses ?? null])
    },
    apply,
  )
  doc.addEventListener('visibilitychange', apply)
  apply()
  return () => {
    stopWatch()
    doc.removeEventListener('visibilitychange', apply)
  }
}
