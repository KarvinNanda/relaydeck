import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planOffice } from '../layout'
import type { Status } from '../status'
import { createWorld, type RoomInput } from '../world'
import { themeOf } from './furniture'
import { createLight } from './light'
import { createPicture } from './picture'
import { strictContext, type StrictContext } from './strict-context'

let contexts: StrictContext[] = []
beforeEach(() => {
  contexts = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    const c = strictContext()
    contexts.push(c)
    return c
  }) as never)
})
afterEach(() => vi.restoreAllMocks())

const ALL: Status[] = ['starting', 'idle', 'busy', 'attention', 'stopped']

function scene(n: number, still = false) {
  let k = 7
  const random = () => ((k = (k * 16807) % 2147483647) - 1) / 2147483646
  const world = createWorld({ random, still })
  const input = (shift: number): RoomInput[] =>
    [0, 1].map((r) =>
      Array.from({ length: n }, (_, i) => ({
        key: `${r}-${i}`, look: r * n + i, status: ALL[(i + r + shift) % 5], done: (i + shift) % 2 === 0,
      })),
    )
  const plan = planOffice(1280, 760, input(0).map((r) => r.map((f) => f.key)), false)
  world.sync(input(0), plan)
  return { world, plan, input }
}

describe('the picture', () => {
  it.each([1, 7, 20])('40 s of office life with 2 x %i folders draws no broken value', (n) => {
    const { world, plan, input } = scene(n)
    const pic = createPicture(document.createElement('canvas'))!
    pic.resize(plan, [0, 1].map((i) => ({ theme: themeOf(i), folders: n })), world.seats, 2)
    for (let i = 0; i < 800; i++) {
      if (i % 60 === 0) {
        world.sync(input(i / 60), plan)
        world.fly('0-0', '1-0')
      }
      world.step(0.05)
      if (i % 3 === 0) pic.draw(world, 0.05, false)
    }
    for (const c of contexts) expect(c.depth).toBe(0)
  })

  it('a still picture has no particles', () => {
    const { world } = scene(5, true)
    const light = createLight()
    light.draw(strictContext(), world, 0.05, true)
    expect(light.particles).toBe(0)
  })

  it('never keeps more than 500 particles', () => {
    const { world } = scene(2)
    const light = createLight()
    for (let i = 0; i < 400; i++) {
      world.fly('0-0', '1-0')
      light.draw(strictContext(), world, 0.001, false)
    }
    expect(light.particles).toBe(500)
  })

  it('no 2D context: null instead of an error', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null as never)
    expect(createPicture(document.createElement('canvas'))).toBeNull()
  })
})
