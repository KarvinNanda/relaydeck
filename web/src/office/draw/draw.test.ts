import { describe, expect, it } from 'vitest'
import { planOffice } from '../layout'
import { loungeSeats } from '../seats'
import { IDLE_AT, type Activity, type Station } from '../stations'
import type { Status } from '../status'
import { atDesk, inLounge, onFeet, type DeskPose, type StandPose } from './activities'
import { chair, consoleGame, desk, furniture, LOUNGE, themeOf, THEMES } from './furniture'
import { house } from './house'
import { dressed, HAND_MADE, lookOf, type Look } from './look'
import { createPen, shade } from './pen'
import { strictContext } from './strict-context'

// Time zero is the first frame. The others hit blinks, turns and swings.
const TIMES = [0, 0.05, 1.3, 2.71, 4.15, 77.7]
const STATUSES: Status[] = ['starting', 'idle', 'busy', 'attention', 'stopped']
const LOOKS = Array.from({ length: HAND_MADE * 3 }, (_, i) => i)

function drawn(draw: (p: ReturnType<typeof createPen>) => void): void {
  const c = strictContext()
  draw(createPen(c))
  expect(c.calls).toBeGreaterThan(0)
  expect(c.depth, 'every save is restored').toBe(0)
}

describe('the strict context', () => {
  it('fails on what a canvas hides', () => {
    const c = strictContext()
    expect(() => (c.fillStyle = undefined as unknown as string)).toThrow()
    expect(() => (c.fillStyle = 'rgb(NaN,1,2)')).toThrow()
    expect(() => c.lineTo(NaN, 1)).toThrow()
    expect(() => (c.globalAlpha = 1.2)).toThrow()
    expect(() => c.restore()).toThrow()
  })
})

describe('people', () => {
  it('the hand made looks differ from each other, and every look is stable', () => {
    const seen = new Set(LOOKS.map((n) => JSON.stringify(lookOf(n))))
    expect(seen.size).toBe(LOOKS.length)
    expect(lookOf(7)).toEqual(lookOf(7))
  })

  it.each(LOOKS)('look %i is drawn in every pose at the desk and on foot', (n) => {
    for (const t of TIMES) {
      const m = { t, seed: (n * 2.37) % 9 }
      for (const k of ['work', 'wait', 'asleep', 'phone'] as DeskPose[]) drawn((p) => atDesk(p, lookOf(n), k, m))
      for (const k of ['wave', 'cheer', 'walk', 'hurry'] as StandPose[]) {
        for (const dir of [-1, 1]) drawn((p) => onFeet(p, lookOf(n), k, dir, m))
      }
    }
  })

  const acts: [Station, Activity][] = Object.entries(IDLE_AT).flatMap(([s, list]) =>
    list.map((a): [Station, Activity] => [s as Station, a]),
  )
  acts.push(['talk', 'chat'], ['sofa', 'chat'], ['bed', 'nap'], ['rug', 'bag'], ['sofa', 'bag'])

  it.each(acts)('at the %s: %s', (station, act) => {
    for (const n of LOOKS) {
      for (const t of TIMES) {
        for (const left of [true, false]) {
          for (const mate of [true, false]) {
            drawn((p) =>
              inLounge(p, lookOf(n), act, { station, left, mate, gap: 56, flip: left ? 1 : -1 }, { t, seed: n * 0.7 }),
            )
          }
        }
      }
    }
  })
})

describe('clothes in the colour of the workspace', () => {
  const inRoom = (room: number) => LOOKS.map((n) => dressed(lookOf(n), themeOf(room).color, n))

  it('change only colours, so people stay who they are', () => {
    const who = ({ skin, hair, hairColor, outfit, w, h, extras }: Look) => ({ skin, hair, hairColor, outfit, w, h, extras })
    expect(inRoom(0).map(who)).toEqual(LOOKS.map((n) => who(lookOf(n))))
  })

  it('have at most three shades in one room, and no shade of another room', () => {
    const shades = THEMES.map((_, i) => new Set(inRoom(i).map((l) => l.top)))
    for (const s of shades) expect(s.size).toBeLessThanOrEqual(3)
    expect(new Set(shades.flatMap((s) => [...s])).size).toBe(shades.reduce((n, s) => n + s.size, 0))
  })

  it('an overall is dyed whole, because its bib hides the top', () => {
    const overalls = inRoom(1).filter((l) => l.outfit === 'overall')
    expect(overalls.length).toBeGreaterThan(0)
    for (const l of overalls) expect(l.pants).toBe(l.top)
  })

  it('are drawn in every pose', () => {
    for (let room = 0; room < THEMES.length; room++) {
      for (const [n, l] of inRoom(room).entries()) {
        const m = { t: 1.3, seed: n }
        drawn((p) => atDesk(p, l, 'work', m))
        drawn((p) => onFeet(p, l, 'walk', 1, m))
        drawn((p) => inLounge(p, l, 'nap', { station: 'bed', left: true, mate: false, gap: 0, flip: 1 }, m))
      }
    }
  })

  it('a sleeping person has a blanket in the colour of the workspace, in a lab coat too', () => {
    const lab = LOOKS.find((n) => lookOf(n).outfit === 'lab')!
    const l = dressed(lookOf(lab), themeOf(1).color, lab)
    const c = strictContext()
    const fills: string[] = []
    const spy = new Proxy(c, {
      get: (t, k) => Reflect.get(t, k),
      set(t, k, v) {
        if (k === 'fillStyle') fills.push(v)
        return Reflect.set(t, k, v)
      },
    })
    inLounge(createPen(spy), l, 'nap', { station: 'bed', left: true, mate: false, gap: 0, flip: 1 }, { t: 1.3, seed: 1 })
    expect(fills).toContain(shade(l.top, 0.9))
    expect(fills).not.toContain(shade('#8d9ac0', 0.9))
  })
})

describe('rooms', () => {
  it('draws every desk, chair and piece of furniture', () => {
    for (const theme of [...THEMES, LOUNGE]) {
      for (const status of STATUSES) {
        for (const t of TIMES) drawn((p) => desk(p, theme, status, t > 1, t, 3.3))
      }
      drawn((p) => chair(p, theme, true))
    }
    for (const s of Object.keys(IDLE_AT) as Station[]) for (const gap of [0, 12, 56]) drawn((p) => furniture(p, s, gap))
    for (const t of TIMES) drawn((p) => consoleGame(p, t))
  })

  it.each([
    [1280, 760, 13],
    [1920, 1040, 1],
    [375, 700, 24],
  ])('draws the house at %ix%i with %i folders', (w, h, n) => {
    const folders = [Array.from({ length: n }, (_, i) => `api-${i}`), []]
    const plan = planOffice(w, h, folders, w < 768)
    const rooms = folders.map((f, i) => ({ theme: themeOf(i + 7), folders: f.length }))
    drawn((p) => house(p, plan, rooms, loungeSeats(plan)))
  })
})

describe('loungeSeats', () => {
  it('gives every place one seat, and pairs point at each other', () => {
    for (const n of [1, 5, 13, 40]) {
      const plan = planOffice(1280, 760, [Array.from({ length: n }, () => 'api')], false)
      const seats = loungeSeats(plan)
      expect(seats).toHaveLength(plan.rooms[1].cells.length)
      expect(new Set(seats.map((s) => s.cell)).size).toBe(seats.length)
      seats.forEach((s, i) => {
        if (s.mate < 0) return
        expect(seats[s.mate].mate).toBe(i)
        expect(seats[s.mate].station).toBe(s.station)
        expect(seats[s.mate].cell.y).toBe(s.cell.y)
        expect(seats[s.mate].left).toBe(!s.left)
      })
    }
  })
})

describe('shade', () => {
  it('stays inside the colour range', () => {
    expect(shade('#ffffff', 1.5)).toBe('rgb(255,255,255)')
    expect(shade('#102030', 0.5)).toBe('rgb(8,16,24)')
  })
})
