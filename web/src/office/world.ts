// The simulation behind the Office: who is where, who walks, which message
// flies. It is always corrected from the full state (sync), never built up
// from events alone, so a missed event cannot leave somebody at a wrong place.
// No DOM and no canvas: random numbers come from outside, time comes in step.
import type { Cell, Plan } from './layout'
import { loungeSeats, type Seat } from './seats'
import { IDLE_AT, type Activity } from './stations'
import type { Status } from './status'

export interface FolderInput {
  key: string // folderKey(workspace, folder)
  look: number
  status: Status
  done: boolean // finished work the user has not looked at (stores/done.ts)
}

export type RoomInput = readonly FolderInput[]

export type Place = 'desk' | 'stand' | 'lounge'

interface Step {
  x: number
  y: number
  lift: boolean // this part goes through the lift
}

export interface Person {
  key: string
  look: number
  seed: number // so nobody moves in step with a neighbour
  status: Status
  done: boolean
  room: number // index in plan.rooms
  cell: number // index of the desk in that room
  place: Place // where the person is, or walks to
  path: Step[] // empty: arrived
  speed: number
  fast: boolean
  dir: 1 | -1
  x: number
  y: number
  seat: number // index in seats, -1 for none. Taken when the walk starts.
  act: Activity | null // what an idle or sleeping person does in the lounge
  nextAct: number // when an idle person does something else
  cheerUntil: number // 0: not cheering
  says: { text: string; until: number } | null
}

export interface Capsule {
  path: { x: number; y: number }[]
  length: number
  at: number // 0 to 1
}

const CHEER = 1.5
const SAY = 1.5
const FLIGHT = 0.45
const HURRY = 0.8 // seconds for a walk back to work
const STROLL = 2.6
const MAX_STEP = 0.05 // a laptop that wakes up must not jump hours ahead

export interface WorldOptions {
  random?: () => number
  // No walking, no capsules, nobody changes activity (prefers-reduced-motion).
  still?: boolean
}

export interface World {
  readonly time: number
  readonly plan: Plan | null
  readonly people: readonly Person[] // in workspace and folder order
  readonly seats: readonly Seat[]
  readonly capsules: readonly Capsule[]
  // Something moves fast, so the picture needs the full frame rate.
  readonly hurry: boolean
  sync(rooms: readonly RoomInput[], plan: Plan, snap?: boolean): void
  step(dt: number): void
  fly(from: string, to: string, stop?: boolean): boolean
  say(key: string, text: string): void
  mate(p: Person): Person | null
  deskOf(p: Person): Cell
  spotOf(p: Person): Cell // the desk or seat the person belongs to now
}

export function createWorld({ random = Math.random, still = false }: WorldOptions = {}): World {
  let time = 0
  let plan: Plan | null = null
  let seats: Seat[] = []
  let people: Person[] = []
  let byKey = new Map<string, Person>()
  let capsules: Capsule[] = []

  const pick = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(random() * list.length))]
  const deskOf = (p: Person): Cell => plan!.rooms[p.room].cells[p.cell]
  const spotOf = (p: Person): Cell => (p.place === 'lounge' ? seats[p.seat].cell : deskOf(p))
  const holder = (seat: number): Person | undefined => people.find((p) => p.seat === seat)

  function goal(p: Person): { x: number; y: number } {
    const c = spotOf(p)
    return { x: c.x - (p.place === 'stand' ? 20 * plan!.scale : 0), y: c.y }
  }

  function put(p: Person): void {
    p.path = []
    Object.assign(p, goal(p))
  }

  // go sends a person to a place, from wherever they are now. Another floor
  // means a walk to the lift at the left and out again.
  function go(p: Person, place: Place, fast: boolean, snap: boolean): void {
    p.place = place
    const to = goal(p)
    if (snap || still || Math.hypot(to.x - p.x, to.y - p.y) < 4) {
      put(p)
      return
    }
    const liftX = plan!.shaft / 2 - 1
    p.path =
      Math.abs(to.y - p.y) < 4
        ? [{ ...to, lift: false }]
        : [
            { x: liftX, y: p.y, lift: false },
            { x: liftX, y: to.y, lift: true },
            { ...to, lift: false },
          ]
    let length = 0
    let from = { x: p.x, y: p.y }
    for (const s of p.path) {
      length += Math.hypot(s.x - from.x, s.y - from.y)
      from = s
    }
    p.speed = Math.max(length / (fast ? HURRY : STROLL), 70 * plan!.scale + 30)
    p.fast = fast
  }

  function actAt(p: Person): Activity {
    const { station } = seats[p.seat]
    if (p.status === 'stopped') return station === 'bed' ? 'nap' : 'bag'
    return pick(IDLE_AT[station])
  }

  function fitsSeat(p: Person): boolean {
    const { station } = seats[p.seat]
    if (p.act === null) return false
    if (p.status === 'stopped') return p.act === (station === 'bed' ? 'nap' : 'bag')
    return IDLE_AT[station].includes(p.act)
  }

  // rest sends an idle or stopped person to a free seat in the lounge. When
  // it is full, they stay at their desk.
  function rest(p: Person, snap: boolean): void {
    p.nextAct = time + 15 + random() * 14
    const free = seats.map((_, i) => i).filter((i) => i !== p.seat && !holder(i))
    if (free.length === 0) {
      if (p.seat >= 0) p.act = actAt(p)
      else go(p, 'desk', false, snap)
      return
    }
    const beds = free.filter((i) => seats[i].station === 'bed')
    const singles = free.filter((i) => seats[i].mate < 0 && seats[i].station !== 'bed')
    const awake = free.filter((i) => seats[i].station !== 'bed')
    const withMate = awake.filter((i) => seats[i].mate >= 0 && holder(seats[i].mate)?.status === 'idle')
    if (p.status === 'stopped') p.seat = pick(beds.length ? beds : singles.length ? singles : free)
    else if (withMate.length && random() < 0.6) p.seat = pick(withMate)
    else p.seat = pick(awake.length && random() < 0.9 ? awake : free)
    p.act = actAt(p)
    go(p, 'lounge', false, snap)
  }

  // settle brings a person to the place of their status. snap: at once, and
  // without a cheer.
  function settle(p: Person, snap: boolean): void {
    if (p.status === 'idle' || p.status === 'stopped') {
      if (p.status === 'idle' && p.done && !snap && !still) {
        // Finished work: first cheer next to the desk, then the lounge.
        p.cheerUntil = time + CHEER
        go(p, 'stand', true, false)
        return
      }
      p.cheerUntil = 0
      rest(p, snap)
      return
    }
    p.seat = -1
    p.act = null
    p.cheerUntil = 0
    go(p, p.status === 'attention' ? 'stand' : 'desk', true, snap)
  }

  function newPerson(f: FolderInput): Person {
    return {
      key: f.key, look: f.look, seed: (f.look * 2.37) % 9, status: f.status, done: f.done,
      room: 0, cell: 0, place: 'desk', path: [], speed: 0, fast: false, dir: 1, x: 0, y: 0,
      seat: -1, act: null, nextAct: 0, cheerUntil: 0, says: null,
    }
  }

  // place puts everybody at their place at once: first load, a new layout,
  // somebody added or removed, a reconnect. Seats are kept where they can be,
  // so a small resize does not shuffle the lounge.
  function place(rooms: readonly RoomInput[], next: Plan): void {
    plan = next
    seats = loungeSeats(next)
    capsules = [] // their path belongs to the old layout, and they carry no state
    const old = byKey
    const taken = new Set<number>()
    people = []
    byKey = new Map()
    rooms.forEach((folders, room) =>
      folders.forEach((f, cell) => {
        const p = old.get(f.key) ?? newPerson(f)
        Object.assign(p, { look: f.look, status: f.status, done: f.done, room, cell, cheerUntil: 0 })
        const rests = p.status === 'idle' || p.status === 'stopped'
        if (!rests || p.seat >= seats.length || taken.has(p.seat)) p.seat = -1
        if (p.seat >= 0) taken.add(p.seat)
        people.push(p)
        byKey.set(p.key, p)
      }),
    )
    for (const p of people) {
      if (p.seat < 0) {
        settle(p, true)
        continue
      }
      if (!fitsSeat(p)) p.act = actAt(p)
      p.place = 'lounge'
      put(p)
    }
  }

  function sync(rooms: readonly RoomInput[], next: Plan, snap = false): void {
    const keys = rooms.flatMap((r) => r.map((f) => f.key))
    const same = keys.length === people.length && keys.every((k, i) => people[i].key === k)
    if (snap || next !== plan || !same) {
      place(rooms, next)
      return
    }
    rooms.flat().forEach((f, i) => {
      const p = people[i]
      p.look = f.look
      p.done = f.done
      if (f.status === p.status) return
      p.status = f.status
      settle(p, false)
    })
  }

  function walk(p: Person, dt: number): void {
    let left = p.speed * dt
    while (left > 0 && p.path.length > 0) {
      const to = p.path[0]
      const d = Math.hypot(to.x - p.x, to.y - p.y)
      if (Math.abs(to.x - p.x) > 1) p.dir = to.x > p.x ? 1 : -1
      if (d <= left) {
        p.x = to.x
        p.y = to.y
        p.path.shift()
        left -= d
      } else {
        p.x += ((to.x - p.x) / d) * left
        p.y += ((to.y - p.y) / d) * left
        left = 0
      }
    }
    // The cheer starts when the person stands there, not on the way.
    if (p.path.length === 0 && p.cheerUntil > 0) p.cheerUntil = time + CHEER
  }

  function step(dt: number): void {
    dt = Math.min(MAX_STEP, Math.max(0, dt))
    time += dt
    for (const c of capsules) c.at += dt / FLIGHT
    capsules = capsules.filter((c) => c.at < 1)
    for (const p of people) {
      if (p.says && time >= p.says.until) p.says = null
      if (p.path.length > 0) walk(p, dt)
      else if (p.cheerUntil > 0) {
        if (time < p.cheerUntil) continue
        p.cheerUntil = 0
        rest(p, false)
      } else if (p.status === 'idle' && !still && time >= p.nextAct) rest(p, false)
    }
  }

  // fly sends a capsule through the tubes. It returns false when there is
  // nothing to show: an unknown folder (removed meanwhile) or a still picture.
  // stop: the capsule ends in the tube over the target and does not reach it.
  function fly(fromKey: string, toKey: string, stop = false): boolean {
    const from = byKey.get(fromKey)
    const to = byKey.get(toKey)
    if (!plan || !from || !to || from === to || still) return false
    const up = 60 * plan.scale
    const a = nearestRow(from.y)
    const target = spotOf(to)
    const b = target.top + 7
    const path = [
      { x: from.x, y: from.y - up },
      { x: from.x, y: a },
    ]
    if (Math.abs(a - b) > 2) path.push({ x: plan.shaft / 2, y: a }, { x: plan.shaft / 2, y: b })
    path.push({ x: target.x, y: b })
    if (!stop) path.push({ x: target.x, y: target.y - up })
    let length = 0
    for (let i = 1; i < path.length; i++) length += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
    capsules.push({ path, length, at: 0 })
    return true
  }

  // The tube of the row a person is in, also while they walk.
  function nearestRow(y: number): number {
    let best: Cell | null = null
    for (const r of plan!.rooms) {
      for (const c of r.cells) if (!best || Math.abs(c.y - y) < Math.abs(best.y - y)) best = c
    }
    return best!.top + 7
  }

  return {
    get time() {
      return time
    },
    get plan() {
      return plan
    },
    get people() {
      return people
    },
    get seats() {
      return seats
    },
    get capsules() {
      return capsules
    },
    get hurry() {
      return capsules.length > 0 || people.some((p) => p.path.length > 0 && p.fast)
    },
    sync,
    step,
    fly,
    say(key, text) {
      const p = byKey.get(key)
      if (p) p.says = { text, until: time + SAY }
    },
    mate(p) {
      if (p.place !== 'lounge' || p.seat < 0 || seats[p.seat].mate < 0) return null
      const m = holder(seats[p.seat].mate)
      return m && m.status === 'idle' && m.path.length === 0 && m.place === 'lounge' ? m : null
    },
    deskOf,
    spotOf,
  }
}

// along gives the point at u (0 to 1) on the way of a capsule.
export function along(c: Capsule, u: number): { x: number; y: number } {
  let left = Math.min(1, Math.max(0, u)) * c.length
  for (let i = 1; i < c.path.length; i++) {
    const a = c.path[i - 1]
    const b = c.path[i]
    const d = Math.hypot(b.x - a.x, b.y - a.y)
    if (left <= d && d > 0) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d }
    left -= d
  }
  return c.path[c.path.length - 1]
}
