// What the browser tab shows while the user is in another tab: a title like
// "1 needs you · 2 done · 3 busy · relaydeck" and the favicon with a dot.
// The counts cover every workspace, because from another tab none of them
// is visible.
//
// "done" is not a daemon status. It is an agent this tab saw busy while the
// page was hidden (or busy when it was hidden) that is idle now. It clears
// when the page is visible again, because then the user can see the panels.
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
export function faviconHref(c: TabCounts | 'disconnected'): string {
  if (c === 'disconnected' || (!c.needs && !c.done)) return '/favicon.svg'
  const color = c.needs ? AMBER : GREEN
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${MARK}` +
    `<circle cx="19" cy="19" r="5.2" fill="${INK}"/><circle cx="19" cy="19" r="3.6" fill="${color}"/></svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

// createTabTracker keeps the agents seen busy while the page was hidden.
// Seeing busy once is enough: an agent can pass through "starting" on its
// way to idle (/clear fires SessionEnd), and that must still count as done.
export function createTabTracker() {
  const ranHidden = new Set<string>()
  return {
    update(data: State, hidden: boolean): TabCounts {
      if (!hidden) ranHidden.clear()
      const c: TabCounts = { needs: 0, done: 0, busy: 0 }
      for (const ws of data.workspaces) {
        for (const f of ws.folders) {
          // A NUL cannot be in a workspace or folder name, so keys never clash.
          const key = `${ws.name}\u0000${f.name}`
          if (f.status === 'busy') {
            c.busy++
            if (hidden) ranHidden.add(key)
          } else if (f.status === 'attention') {
            c.needs++
          } else if (f.status === 'idle' && ranHidden.has(key)) {
            c.done++
          }
        }
      }
      return c
    },
  }
}
