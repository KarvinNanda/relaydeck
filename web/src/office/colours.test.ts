import { describe, expect, it } from 'vitest'
import { LOUNGE, THEMES } from './draw/furniture'

// How a colour looks with a colour blindness: Machado, Oliveira and
// Fernandes 2009, severity 1.0, applied to linear RGB.
type Matrix = readonly (readonly [number, number, number])[]
const VISION: Record<string, Matrix> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
}

function linear(hex: string): number[] {
  return [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
}
const times = (m: Matrix, v: number[]) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2])

function oklab(rgb: number[]): number[] {
  const lms = times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb)
  return times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]], lms.map(Math.cbrt))
}

// distance is about 2 for a difference people just see, and 100 for black and white.
function distance(a: string, b: string, vision: string): number {
  const see = (hex: string) => oklab(times(VISION[vision], linear(hex)).map((v) => Math.min(1, Math.max(0, v))))
  const [x, y] = [see(a), see(b)]
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]))
}

function closest(colors: readonly string[], vision: string): number {
  return Math.min(...colors.flatMap((a, i) => colors.slice(i + 1).map((b) => distance(a, b, vision))))
}

const colors = THEMES.map((t) => t.color)

describe.each(Object.keys(VISION))('workspace colours in %s vision', (vision) => {
  it('the first three are far apart: most people have no more workspaces', () => {
    expect(closest(colors.slice(0, 3), vision)).toBeGreaterThan(20)
  })
  it('no two look alike', () => {
    expect(closest(colors, vision)).toBeGreaterThan(7)
  })
  it('none looks like the lounge', () => {
    for (const c of colors) expect(distance(c, LOUNGE.color, vision)).toBeGreaterThan(7)
  })
})

describe('the measure', () => {
  it('finds a pair that only some people can tell apart', () => {
    expect(distance('#6aa8ff', '#ff8cc0', 'normal')).toBeGreaterThan(20)
    expect(distance('#6aa8ff', '#ff8cc0', 'protan')).toBeLessThan(10)
  })
})

describe('shapes', () => {
  it('none is a sign that already means something: needs you, stopped, stop', () => {
    const taken: string[] = ['triangle', 'circle', 'square']
    expect(THEMES.filter((t) => taken.includes(t.shape))).toEqual([])
  })
  it('every workspace colour has its own shape', () => {
    expect(new Set(THEMES.map((t) => t.shape)).size).toBe(THEMES.length)
  })
})
