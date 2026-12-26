import { describe, expect, it } from 'vitest'
import { planOffice, type Plan } from './layout'
import type { Status } from './status'
import { along, createWorld, type FolderInput, type Person, type RoomInput, type World } from './world'

// A fixed sequence, so every run is the same.
function randoms(seed = 1): () => number {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

type Office = Record<string, Status>[]

function input(rooms: Office, done: string[] = []): RoomInput[] {
  let look = 0
  return rooms.map((r) =>
    Object.entries(r).map(([key, status]): FolderInput => ({ key, status, look: look++, done: done.includes(key) })),
  )
}

function planFor(rooms: Office, w = 1280, h = 760): Plan {
  return planOffice(w, h, rooms.map((r) => Object.keys(r)), w < 768)
}

function open(rooms: Office, o: { still?: boolean; w?: number; h?: number; seed?: number } = {}) {
  const world = createWorld({ random: randoms(o.seed), still: o.still })
  const plan = planFor(rooms, o.w, o.h)
  world.sync(input(rooms), plan)
  return { world, plan }
}

function run(world: World, seconds: number, each?: () => void): void {
  for (let i = 0; i < Math.round(seconds / 0.05); i++) {
    world.step(0.05)
    each?.()
  }
}

const who = (w: World, key: string): Person => w.people.find((p) => p.key === key)!
const walking = (w: World): number => w.people.filter((p) => p.path.length > 0).length

function atSpot(w: World, p: Person): void {
  const c = w.spotOf(p)
  expect(p.path).toHaveLength(0)
  expect(p.y).toBeCloseTo(c.y)
  expect(Math.abs(p.x - c.x)).toBeLessThanOrEqual(20 * w.plan!.scale + 0.01)
}

function noSharedSeat(w: World): void {
  const taken = w.people.filter((p) => p.seat >= 0).map((p) => p.seat)
  expect(new Set(taken).size).toBe(taken.length)
  for (const s of taken) expect(s).toBeLessThan(w.seats.length)
}

const TEAM: Office = [
  { api: 'busy', web: 'idle', docs: 'stopped' },
  { worker: 'attention', admin: 'starting' },
]

describe('first load', () => {
  it('puts everybody at their place at once, without walking', () => {
    const { world } = open(TEAM)
    expect(walking(world)).toBe(0)
    expect(world.people.map((p) => [p.key, p.place])).toEqual([
      ['api', 'desk'],
      ['web', 'lounge'],
      ['docs', 'lounge'],
      ['worker', 'stand'],
      ['admin', 'desk'],
    ])
    for (const p of world.people) atSpot(world, p)
    expect(['nap', 'bag']).toContain(who(world, 'docs').act)
    noSharedSeat(world)
  })

  it('does not cheer for work that was done before the page opened', () => {
    const world = createWorld({ random: randoms() })
    world.sync(input([{ api: 'idle' }], ['api']), planFor([{ api: 'idle' }]))
    expect(who(world, 'api').cheerUntil).toBe(0)
    expect(who(world, 'api').place).toBe('lounge')
  })
})

describe('status changes', () => {
  it('back to work is fast, to the lounge is slow', () => {
    const { world, plan } = open([{ api: 'idle', web: 'busy' }])
    world.sync(input([{ api: 'busy', web: 'idle' }]), plan)
    expect(world.hurry).toBe(true)
    run(world, 0.95)
    atSpot(world, who(world, 'api'))
    expect(who(world, 'api').place).toBe('desk')
    expect(who(world, 'web').path.length).toBeGreaterThan(0)
    expect(world.hurry).toBe(false)
    run(world, 2)
    atSpot(world, who(world, 'web'))
    expect(who(world, 'web').place).toBe('lounge')
  })

  it('needs you: stands next to the own desk', () => {
    const { world, plan } = open([{ api: 'idle' }])
    world.sync(input([{ api: 'attention' }]), plan)
    run(world, 1)
    const p = who(world, 'api')
    expect(p.place).toBe('stand')
    expect(p.x).toBeLessThan(world.deskOf(p).x)
    expect(p.y).toBeCloseTo(world.deskOf(p).y)
  })

  it('done: cheers about 1.5 s next to the desk, then goes to the lounge', () => {
    const { world, plan } = open([{ api: 'busy' }])
    world.sync(input([{ api: 'idle' }], ['api']), plan)
    const p = who(world, 'api')
    run(world, 1)
    expect(p.place).toBe('stand')
    expect(p.cheerUntil).toBeGreaterThan(0)
    run(world, 1.7)
    expect(p.place).toBe('lounge')
    expect(p.cheerUntil).toBe(0)
  })

  it('done while still on the way to the desk: the cheer starts on arrival', () => {
    const { world, plan } = open([{ api: 'idle' }])
    world.sync(input([{ api: 'busy' }]), plan)
    run(world, 0.1)
    world.sync(input([{ api: 'idle' }], ['api']), plan)
    let arrived = 0
    let left = 0
    run(world, 4, () => {
      const p = who(world, 'api')
      if (!arrived && p.path.length === 0) arrived = world.time
      if (arrived && !left && p.place === 'lounge') left = world.time
    })
    expect(arrived).toBeGreaterThan(0.4)
    expect(left - arrived).toBeGreaterThan(1.4)
  })

  it('idle without done (the user watched, or pressed Esc): no cheer', () => {
    const { world, plan } = open([{ api: 'busy' }])
    world.sync(input([{ api: 'idle' }]), plan)
    expect(who(world, 'api').place).toBe('lounge')
    expect(who(world, 'api').cheerUntil).toBe(0)
  })

  it('new work during the cheer ends it', () => {
    const { world, plan } = open([{ api: 'busy' }])
    world.sync(input([{ api: 'idle' }], ['api']), plan)
    run(world, 0.5)
    world.sync(input([{ api: 'busy' }]), plan)
    run(world, 3)
    expect(who(world, 'api').place).toBe('desk')
    atSpot(world, who(world, 'api'))
  })

  it('a change during a walk turns the person around from where they are', () => {
    const { world, plan } = open([{ api: 'busy' }])
    world.sync(input([{ api: 'idle' }]), plan)
    run(world, 1)
    const p = who(world, 'api')
    const { x, y } = p
    expect(p.path.length).toBeGreaterThan(0)
    world.sync(input([{ api: 'busy' }]), plan)
    expect([p.x, p.y]).toEqual([x, y])
    run(world, 1)
    expect(p.place).toBe('desk')
    atSpot(world, p)
  })

  it('people use the lift: they never move up or down anywhere else', () => {
    const { world, plan } = open([{ api: 'busy' }, { web: 'busy' }])
    world.sync(input([{ api: 'idle' }, { web: 'stopped' }]), plan)
    const before = new Map(world.people.map((p) => [p.key, { x: p.x, y: p.y }]))
    run(world, 4, () => {
      for (const p of world.people) {
        const b = before.get(p.key)!
        if (Math.abs(p.y - b.y) > 0.01) expect(Math.min(p.x, b.x)).toBeLessThan(plan.shaft)
        before.set(p.key, { x: p.x, y: p.y })
      }
    })
    expect(walking(world)).toBe(0)
  })
})

describe('the lounge', () => {
  it('idle people change activity every 15 to 29 s; sleeping ones do not move', () => {
    const { world } = open([{ api: 'idle', web: 'idle', docs: 'stopped' }])
    const seen = new Set<string>()
    const docs = who(world, 'docs').seat
    run(world, 14, () => seen.add(`${who(world, 'api').seat}`))
    expect(seen.size).toBe(1)
    run(world, 120, () => {
      seen.add(`${who(world, 'api').seat}`)
      noSharedSeat(world)
    })
    expect(seen.size).toBeGreaterThan(2)
    expect(who(world, 'docs').seat).toBe(docs)
  })

  it.each([1, 2, 3, 5, 13])('%i folders, all idle: there are free seats to change to', (n) => {
    const { world } = open([Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, 'idle'] as const))])
    expect(world.seats.length).toBeGreaterThanOrEqual(n + 3)
  })

  it('40 folders at 1280x800: when the lounge is full, the rest stay at their desk', () => {
    const rooms: Office = [0, 1, 2, 3].map((r) =>
      Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`api-${r}-${i}`, i % 4 ? 'idle' : 'stopped'] as const)),
    )
    const { world } = open(rooms)
    expect(world.seats.length).toBeLessThan(40)
    const resting = world.people.filter((p) => p.place === 'lounge')
    expect(resting).toHaveLength(world.seats.length)
    for (const p of world.people) if (p.place === 'desk') atSpot(world, p)
    run(world, 60)
    noSharedSeat(world)
  })

  it('a random mix of changes never leaves two people in one seat or somebody lost', () => {
    const random = randoms(42)
    const keys = Array.from({ length: 14 }, (_, i) => `f${i}`)
    const all: Status[] = ['idle', 'busy', 'attention', 'stopped', 'starting']
    let rooms: Office = [Object.fromEntries(keys.map((k) => [k, 'busy'] as const))]
    const { world, plan } = open(rooms)
    for (let i = 0; i < 400; i++) {
      const k = keys[Math.floor(random() * keys.length)]
      const s = all[Math.floor(random() * all.length)]
      rooms = [{ ...rooms[0], [k]: s }]
      world.sync(input(rooms, s === 'idle' && random() < 0.5 ? [k] : []), plan)
      run(world, 0.3)
      noSharedSeat(world)
      for (const p of world.people) {
        expect(p.status).toBe(rooms[0][p.key])
        expect(Number.isFinite(p.x + p.y)).toBe(true)
        if (p.status === 'busy') expect(p.place).toBe('desk')
      }
    }
    run(world, 5)
    for (const p of world.people) if (p.status !== 'idle') atSpot(world, p)
  })
})

describe('changes of the office', () => {
  it('a folder removed while its person walks and a capsule flies to it', () => {
    const { world, plan } = open([{ api: 'busy', web: 'busy' }])
    world.sync(input([{ api: 'busy', web: 'idle' }]), plan)
    expect(world.fly('api', 'web')).toBe(true)
    run(world, 0.1)
    const next: Office = [{ api: 'busy' }]
    world.sync(input(next), planFor(next))
    expect(world.people.map((p) => p.key)).toEqual(['api'])
    expect(world.capsules).toHaveLength(0)
    expect(world.fly('api', 'web')).toBe(false)
    run(world, 1)
  })

  it('a workspace added in front: everybody is placed in the new rooms', () => {
    const { world } = open(TEAM)
    const next: Office = [{ mobile: 'idle' }, ...TEAM]
    world.sync(input(next), planFor(next))
    expect(world.people.map((p) => p.room)).toEqual([0, 1, 1, 1, 2, 2])
    for (const p of world.people) atSpot(world, p)
    noSharedSeat(world)
  })

  it('a resize places people directly and keeps their seats', () => {
    const { world } = open(TEAM)
    const seat = who(world, 'web').seat
    world.sync(input(TEAM), planFor(TEAM, 1270, 750))
    expect(walking(world)).toBe(0)
    expect(who(world, 'web').seat).toBe(seat)
    atSpot(world, who(world, 'web'))
  })

  it('a reconnect snaps to the new state', () => {
    const { world, plan } = open([{ api: 'busy', web: 'idle' }])
    world.sync(input([{ api: 'idle', web: 'busy' }], ['api']), plan, true)
    expect(walking(world)).toBe(0)
    expect(who(world, 'api').place).toBe('lounge')
    expect(who(world, 'web').place).toBe('desk')
  })
})

describe('messages', () => {
  it('a capsule takes about 0.45 s from sender to target', () => {
    const { world } = open([{ api: 'busy', web: 'busy' }])
    world.fly('api', 'web')
    const c = world.capsules[0]
    expect(along(c, 0).x).toBeCloseTo(who(world, 'api').x)
    expect(along(c, 1).x).toBeCloseTo(who(world, 'web').x)
    expect(world.hurry).toBe(true)
    run(world, 0.4)
    expect(world.capsules).toHaveLength(1)
    run(world, 0.1)
    expect(world.capsules).toHaveLength(0)
  })

  it('a capsule that must stop ends above its target', () => {
    const { world } = open([{ api: 'busy', web: 'busy' }])
    world.fly('api', 'web')
    world.fly('api', 'web', true)
    const [full, stopped] = world.capsules.map((c) => along(c, 1))
    expect(stopped.x).toBeCloseTo(full.x)
    expect(stopped.y).toBeLessThan(full.y - 5)
  })

  it('no capsule for an unknown sender, an unknown target or to oneself', () => {
    const { world } = open([{ api: 'busy' }])
    expect(world.fly('gone', 'api')).toBe(false)
    expect(world.fly('api', 'gone')).toBe(false)
    expect(world.fly('api', 'api')).toBe(false)
    world.say('gone', 'from api')
  })

  it('a bubble goes away after 1.5 s', () => {
    const { world } = open([{ api: 'busy' }])
    world.say('api', 'from web')
    run(world, 1.4)
    expect(who(world, 'api').says?.text).toBe('from web')
    run(world, 0.2)
    expect(who(world, 'api').says).toBeNull()
  })
})

describe('time', () => {
  it('a laptop that wakes up after hours moves on by one small step', () => {
    const { world } = open([{ api: 'idle' }])
    world.step(7200)
    expect(world.time).toBeLessThanOrEqual(0.05)
    world.step(-3)
    expect(world.time).toBeLessThanOrEqual(0.05)
  })

  it('still picture: no walking, no capsule, nobody changes activity', () => {
    const { world, plan } = open([{ api: 'busy', web: 'idle' }], { still: true })
    world.sync(input([{ api: 'idle', web: 'idle' }], ['api']), plan)
    expect(walking(world)).toBe(0)
    expect(who(world, 'api').place).toBe('lounge')
    expect(world.fly('api', 'web')).toBe(false)
    const seat = who(world, 'web').seat
    run(world, 60)
    expect(who(world, 'web').seat).toBe(seat)
  })
})
