// One frame of the Office. It reads the world and changes nothing in it.
import type { Plan } from '../layout'
import type { Seat } from '../seats'
import type { Activity } from '../stations'
import { along, type Person, type World } from '../world'
import { atDesk, inLounge, onFeet, type DeskPose } from './activities'
import { chair, consoleGame, desk } from './furniture'
import { at, house, type HouseRoom } from './house'
import { createLight, playing } from './light'
import { dressed, lookOf, type Look } from './look'
import { createPen, type Pen } from './pen'

const AT_DESK: Record<Person['status'], DeskPose> = {
  busy: 'work', attention: 'work', starting: 'wait', idle: 'phone', stopped: 'asleep',
}
const LYING: readonly Activity[] = ['nap', 'bag', 'bedphone']
const STILL_TIME = 1.3 // a moment at which every pose looks right

export interface Picture {
  // resize draws the still parts for a new layout.
  resize(plan: Plan, rooms: readonly HouseRoom[], seats: readonly Seat[], dpr: number): void
  draw(world: World, dt: number, still: boolean): void
}

// createPicture returns null when the browser gives no 2D context.
export function createPicture(cv: HTMLCanvasElement): Picture | null {
  const back = document.createElement('canvas')
  const c = cv.getContext('2d')
  const b = back.getContext('2d')
  if (!c || !b) return null
  const p = createPen(c)
  const backPen = createPen(b)
  const light = createLight()
  const looks = new Map<string, Look>()
  let plan: Plan
  let rooms: readonly HouseRoom[] = []
  let ratio = 1
  let lit: number[] = [] // per room: 1 when somebody works, fades to 0

  function look(n: number, color: string): Look {
    const key = n + color
    let l = looks.get(key)
    if (!l) looks.set(key, (l = dressed(lookOf(n), color, n)))
    return l
  }

  function resize(next: Plan, nextRooms: readonly HouseRoom[], seats: readonly Seat[], dpr: number): void {
    plan = next
    rooms = nextRooms
    ratio = dpr
    lit = []
    for (const x of [cv, back]) {
      x.width = Math.round(plan.width * dpr)
      x.height = Math.round(plan.height * dpr)
    }
    b!.setTransform(dpr, 0, 0, dpr, 0, 0)
    house(backPen, plan, rooms, seats)
  }

  function draw(world: World, dt: number, still: boolean): void {
    const t = still ? STILL_TIME : world.time
    c!.setTransform(1, 0, 0, 1, 0, 0)
    c!.drawImage(back, 0, 0)
    c!.setTransform(ratio, 0, 0, ratio, 0, 0)
    roomLight(world, dt, still)
    for (const q of world.people) deskOf(world, q, t)
    world.seats.forEach((s, i) => {
      if (s.station !== 'console' || !s.left || !playing(world, i)) return
      at(p, (s.cell.x + world.seats[s.mate].cell.x) / 2, s.cell.y, plan.scale, () => consoleGame(p, t))
    })
    // People who walk pass in front of the others.
    for (const q of world.people) if (q.path.length === 0) body(world, q, t)
    for (const q of world.people) if (q.path.length > 0) body(world, q, t)
    for (const m of world.capsules) {
      for (let i = 9; i >= 0; i--) {
        const { x, y } = along(m, m.at - i * 0.022)
        c!.globalAlpha = (1 - i / 10) * 0.8
        p.oval(x, y, i ? 4 : 6.5, i ? 4 : 6.5, i ? '#9fe3ff' : '#fff')
      }
      c!.globalAlpha = 1
    }
    light.draw(c!, world, dt, still)
  }

  // A room where nobody works is dark.
  function roomLight(world: World, dt: number, still: boolean): void {
    rooms.forEach((_, i) => {
      const on = world.people.some((q) => q.room === i && q.status !== 'idle' && q.status !== 'stopped') ? 1 : 0
      const now = still ? on : (lit[i] ?? on)
      lit[i] = now + (on - now) * Math.min(1, dt * 4)
      if (lit[i] > 0.98) return
      const r = plan.rooms[i]
      c!.globalAlpha = (1 - lit[i]) * 0.42
      p.box(r.x, r.y + r.head - 2, r.w, r.h - r.head + 2, 4, '#0a0f24')
      c!.globalAlpha = 1
    })
  }

  function deskOf(world: World, q: Person, t: number): void {
    const cell = world.deskOf(q)
    const s = plan.scale
    const { theme } = rooms[q.room]
    if (q.status === 'busy' || q.status === 'attention') {
      p.box(cell.x - 17 * s, cell.top + 14, 34 * s, 3 * s, 1.5 * s, '#fff') // the lamp is on
    }
    at(p, cell.x, cell.y, s, () => {
      p.oval(4, 1, 46, 4, 'rgba(0,0,0,.22)')
      desk(p, theme, q.status, q.look % 2 === 1, t, q.seed)
      chair(p, theme, q.status === 'stopped')
    })
  }

  function body(world: World, q: Person, t: number): void {
    const s = plan.scale
    const l = look(q.look, rooms[q.room].theme.color)
    const m = { t, seed: q.seed }
    if (q.path[0]?.lift) cabin(p, plan, q.y)
    at(p, q.x, q.y, s, () => {
      const walks = q.path.length > 0
      if (!walks && q.place === 'lounge' && q.act) {
        const seat = world.seats[q.seat]
        const act = nowDoing(world, q)
        const lies = LYING.includes(act)
        const flip = seat.left || act === 'bag' ? 1 : -1
        if (!lies) stretch(p, l, 0, 1)
        if (flip < 0) p.c.scale(-1, 1)
        inLounge(p, l, act, { station: seat.station, left: seat.left, mate: world.mate(q) !== null, gap: seat.gap, flip }, m)
      } else if (!walks && q.place === 'desk') {
        stretch(p, l, -14, 0.5)
        atDesk(p, l, AT_DESK[q.status], m)
      } else {
        stretch(p, l, 0, 1)
        const pose = walks ? (q.fast ? 'hurry' : 'walk') : q.status === 'attention' ? 'wave' : 'cheer'
        onFeet(p, l, pose, q.dir, m)
      }
    })
  }

  return { resize, draw }
}

// Two people at the bar table, or both with a coffee on the sofa, talk.
export function nowDoing(world: World, q: Person): Activity {
  const { station } = world.seats[q.seat]
  const mate = world.mate(q)
  if (q.status !== 'idle' || !mate) return q.act!
  if (station === 'talk') return 'chat'
  return station === 'sofa' && q.act === 'coffee' && mate.act === 'coffee' ? 'chat' : q.act!
}

// The shadow and the size of a body. A seated person varies less, so the
// hands still reach the desk.
function stretch(p: Pen, l: Look, x: number, k: number): void {
  p.oval(x, 1, 17 * l.w, 3.4, 'rgba(0,0,0,.26)')
  p.c.scale(1 + (l.w - 1) * k, 1 + (l.h - 1) * k)
}

function cabin(p: Pen, plan: Plan, y: number): void {
  const s = plan.scale
  const w = plan.shaft - 6
  p.box(4, y - 104 * s, w, 108 * s, 3, '#2f3a5e')
  p.box(6, y - 102 * s, w - 4, 104 * s, 2, '#ffe9bd')
  p.box(6, y, w - 4, 3, 0, '#8a93b3')
}
