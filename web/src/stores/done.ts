// Which folders are "done": the agent finished work and the user has not
// looked at its terminal since. The daemon has no such status. It is kept in
// memory only, for both views, and is not the "done" of the tab title
// (tabstatus.ts), which only counts while the page is hidden.
import { reactive, watch } from 'vue'
import type { State } from '../types'
import { folderKey } from './keys'

interface Entry {
  worked: boolean // seen busy or waiting for the user since the last idle
  done: boolean
}

// createDone holds the rule. update takes every state in order.
export function createDone() {
  let entries = new Map<string, Entry>()
  return {
    // seen says whether the user can see that folder's terminal now.
    update(data: State, seen: (key: string) => boolean): Set<string> {
      const next = new Map<string, Entry>()
      const done = new Set<string>()
      for (const ws of data.workspaces) {
        for (const f of ws.folders) {
          const key = folderKey(ws.name, f.name)
          const e = entries.get(key) ?? { worked: false, done: false }
          if (f.status === 'busy' || f.status === 'attention') {
            next.set(key, { worked: true, done: false })
          } else if (f.status === 'starting') {
            // /clear passes through starting on the way to idle
            next.set(key, { worked: e.worked, done: false })
          } else if (f.status === 'idle') {
            const d = (e.worked || e.done) && !seen(key)
            next.set(key, { worked: false, done: d })
            if (d) done.add(key)
          }
          // stopped: forgotten, and so is a folder that is gone
        }
      }
      entries = next
      return done
    },
  }
}

// ---- the store of the app ----

const state = reactive({
  done: new Set<string>(),
  shown: {} as Record<string, readonly string[]>, // per view: terminals on screen
  pageVisible: true,
})

export const doneStore = {
  has: (ws: string, folder: string): boolean => state.done.has(folderKey(ws, folder)),
  // A view reports which terminals it really shows, and an empty list when
  // it goes away.
  show(view: 'panels' | 'office', keys: readonly string[]): void {
    state.shown[view] = keys
  },
}

// startDone follows the state. The watch is sync, so a busy and an idle that
// arrive together are still two steps.
export function startDone(src: { state: { data: State | null } }, doc: Document = document): () => void {
  const tracker = createDone()
  const onVisibility = () => {
    state.pageVisible = doc.visibilityState !== 'hidden'
  }
  onVisibility()
  const stop = watch(
    () => {
      const statuses = src.state.data?.workspaces.map((w) => w.folders.map((f) => [w.name, f.name, f.status]))
      return JSON.stringify([statuses ?? null, state.pageVisible, state.shown])
    },
    () => {
      const data = src.state.data
      if (!data) return
      const visible = new Set(state.pageVisible ? Object.values(state.shown).flat() : [])
      const next = tracker.update(data, (key) => visible.has(key))
      const same = next.size === state.done.size && [...next].every((k) => state.done.has(k))
      if (!same) state.done = next
    },
    { immediate: true, flush: 'sync' },
  )
  doc.addEventListener('visibilitychange', onVisibility)
  return () => {
    stop()
    doc.removeEventListener('visibilitychange', onVisibility)
    state.done = new Set()
  }
}
