import { describe, expect, it } from 'vitest'
import { MIN_SCALE, planOffice, splitName, type Plan } from './layout'

const NAMES = ['api', 'web', 'docs', 'worker', 'mobile', 'admin', 'infra', 'reports', 'scripts']

// n folders in workspaces of mixed size, always the same for one n.
function office(n: number): string[][] {
  const out: string[][] = []
  const sizes = [4, 2, 7, 1, 9, 3, 6, 5, 8]
  for (let i = 0, left = n; left > 0; i++) {
    const k = Math.min(left, sizes[i % sizes.length])
    out.push(NAMES.slice(0, k))
    left -= k
  }
  return out
}

function check(p: Plan, folders: string[][]): void {
  expect(p.rooms).toHaveLength(folders.length + 1)
  p.rooms.forEach((r, i) => {
    expect(r.x).toBeGreaterThanOrEqual(p.shaft)
    expect(r.y).toBeGreaterThanOrEqual(0)
    expect(r.x + r.w).toBeLessThanOrEqual(p.width + 0.01)
    expect(r.y + r.h).toBeLessThanOrEqual(p.height + 0.01)
    expect(r.cells.length).toBeGreaterThanOrEqual(folders[i]?.length ?? 2)
    for (const c of r.cells) {
      expect(c.x - c.w / 2).toBeGreaterThanOrEqual(r.x - 0.01)
      expect(c.x + c.w / 2).toBeLessThanOrEqual(r.x + r.w + 0.01)
      expect(c.top).toBeGreaterThanOrEqual(r.y + r.head - 0.01)
      expect(c.y + p.band).toBeLessThanOrEqual(r.y + r.h + 0.01)
    }
    const next = p.rooms[i + 1]
    if (next) {
      const right = next.y === r.y && next.x >= r.x + r.w
      const below = next.y >= r.y + r.h
      expect(right || below, `room ${i + 1} comes after room ${i}`).toBe(true)
    }
  })
}

describe('planOffice', () => {
  const sizes: [string, number, number, boolean][] = [
    ['1280x800', 1280, 760, false],
    ['1920x1080', 1920, 1040, false],
    ['1024x768', 1024, 728, false],
    ['375x812', 375, 700, true],
  ]
  for (const [name, w, h, phone] of sizes) {
    for (const n of [1, 13, 24, 40]) {
      it(`${name} with ${n} folders: inside the window, in order, no overlap`, () => {
        const p = planOffice(w, h, office(n), phone)
        const mustFit = n <= 13 || (!phone && n <= 24) || w >= 1280
        if (mustFit) expect(p.fits).toBe(true)
        expect(p.fits).toBe(p.fits && p.scale >= MIN_SCALE)
        if (p.fits) check(p, office(n))
      })
    }
  }

  it('says no when people would be too small to recognise', () => {
    expect(planOffice(375, 700, office(60), true).fits).toBe(false)
  })

  it('gives an empty workspace a room and always has a lounge', () => {
    const p = planOffice(1280, 760, [[], ['api']], false)
    check(p, [[], ['api']])
    expect(planOffice(1280, 760, [], false).rooms).toHaveLength(1)
  })
})

describe('splitName', () => {
  it('keeps a name that fits, and breaks a long one at a dash near the middle', () => {
    expect(splitName('api', 12, 2)).toEqual(['api'])
    expect(splitName('billing-service-api', 14, 2)).toEqual(['billing-', 'service-api'])
  })

  it('cuts the middle only when it has to, never over the width', () => {
    expect(splitName('averyveryverylongname', 12, 2)).toEqual(['avery…name'])
    expect(splitName('billing-service-api', 12, 1)).toEqual(['billi…-api'])
    for (const chars of [1, 2, 3, 5, 9]) {
      for (const line of splitName('billing-service-with-a-long-name', chars, 2)) {
        expect(line.length).toBeLessThanOrEqual(Math.max(1, chars - 2))
        expect(line.length).toBeGreaterThan(0)
      }
    }
  })
})
