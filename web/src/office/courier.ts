// Which message events the Office shows. A message sends many events (queued,
// nudged, delivered), so a capsule flies only for the first one. The age
// check keeps an old message quiet when its state changes after a page load.
import type { Message } from '../types'

const FRESH_MS = 10_000
const REMEMBER = 500

export interface Courier {
  // fly: a capsule from sender to target. say: "from <sender>" at the target.
  handle(m: Message): 'fly' | 'say' | null
}

export function createCourier(now: () => number = Date.now): Courier {
  const seen = new Set<string>()
  const said = new Set<string>()

  // first remembers an id and reports whether it is new. Old ids are dropped,
  // so a page that stays open for weeks does not grow.
  function first(set: Set<string>, id: string): boolean {
    if (set.has(id)) return false
    set.add(id)
    if (set.size > REMEMBER) set.delete(set.values().next().value!)
    return true
  }

  return {
    handle(m) {
      const fresh = first(seen, m.id)
      if (m.state === 'delivered') return first(said, m.id) ? 'say' : null
      if (m.state === 'rejected') return null
      const age = now() - Date.parse(m.created)
      return fresh && age < FRESH_MS ? 'fly' : null // NaN is not fresh
    },
  }
}
