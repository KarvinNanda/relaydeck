// Which look a folder has and which colour a room has. Both get the lowest
// free number the first time this browser sees them and keep it, so a folder
// is the same person after a reload.
import { folderKey } from '../stores/keys'

export const LOOKS_KEY = 'relaydeck.office.v1'

type Numbers = Record<string, number>

// clean copies the valid entries into an object without a prototype, so a
// workspace called "constructor" is a normal key.
function clean(v: unknown): Numbers {
  const out: Numbers = Object.create(null)
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return out
  const used = new Set<number>()
  for (const [k, n] of Object.entries(v)) {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 9999 || used.has(n)) continue
    used.add(n)
    out[k] = n
  }
  return out
}

function giveNumbers(map: Numbers, keys: string[]): boolean {
  const used = new Set(Object.values(map))
  let changed = false
  let next = 0
  for (const k of keys) {
    if (k in map) continue
    while (used.has(next)) next++
    map[k] = next
    used.add(next)
    changed = true
  }
  return changed
}

function drop(map: Numbers, keep: Set<string>): boolean {
  let changed = false
  for (const k of Object.keys(map)) {
    if (keep.has(k)) continue
    delete map[k]
    changed = true
  }
  return changed
}

export interface Looks {
  sync(workspaces: readonly { name: string; folders: readonly { name: string }[] }[], connected: boolean): void
  folder(ws: string, folder: string): number
  room(ws: string): number
}

export function createLooks(storage: Storage | null): Looks {
  let folders: Numbers = clean(null)
  let rooms: Numbers = clean(null)
  try {
    const raw = JSON.parse(storage?.getItem(LOOKS_KEY) ?? 'null') as { folders?: unknown; rooms?: unknown } | null
    folders = clean(raw?.folders)
    rooms = clean(raw?.rooms)
  } catch {
    // blocked or damaged storage: looks follow the folder order
  }
  return {
    // A number is taken back only when a connected snapshot no longer has the
    // folder. An old state must not make somebody a stranger.
    sync(workspaces, connected) {
      const names = workspaces.map((w) => w.name)
      const keys = workspaces.flatMap((w) => w.folders.map((f) => folderKey(w.name, f.name)))
      let changed = false
      if (connected) {
        changed = drop(folders, new Set(keys)) || changed
        changed = drop(rooms, new Set(names)) || changed
      }
      changed = giveNumbers(folders, keys) || changed
      changed = giveNumbers(rooms, names) || changed
      if (!changed) return
      try {
        storage?.setItem(LOOKS_KEY, JSON.stringify({ folders, rooms }))
      } catch {
        // the looks last until the page reloads
      }
    },
    folder: (ws, folder) => folders[folderKey(ws, folder)] ?? 0,
    room: (ws) => rooms[ws] ?? 0,
  }
}
