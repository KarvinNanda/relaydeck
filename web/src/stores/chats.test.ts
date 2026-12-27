import { describe, expect, it } from 'vitest'
import { chatLimit, createChats, pairWidth, sideFits, sideWidth } from './chats'

describe('how many chats fit', () => {
  it.each([
    [767, 12, true, 1],
    [959, 12, false, 1],
    [960, 12, false, 2],
    [1423, 12, false, 2],
    [1424, 12, false, 4],
    [1495, 13, false, 2],
    [1496, 13, false, 4],
    [2560, 12, true, 1], // a phone is full screen, whatever its width says
  ])('%i px at %i px font (phone %s): %i', (area, font, phone, want) => {
    expect(chatLimit(area, font, phone)).toBe(want)
  })

  it('two columns are as wide as two terminals of 60 characters', () => {
    expect(pairWidth(12)).toBe(944)
    expect(pairWidth(16)).toBeGreaterThan(2 * 60 * 0.6 * 16)
  })

  it('Side needs room for itself and the office', () => {
    expect(sideFits(959)).toBe(false)
    expect(sideFits(960)).toBe(true)
  })
})

describe('the width of Side', () => {
  it('one or two chats are one column, more are two', () => {
    expect(sideWidth(1000, 1, 12)).toBe(480)
    expect(sideWidth(1440, 2, 12)).toBeCloseTo(633.6)
    expect(sideWidth(1440, 3, 12)).toBe(944)
    expect(sideWidth(2000, 4, 12)).toBe(1240)
  })
  it('never takes the last 480 px of the office, even with a large font', () => {
    expect(sideWidth(1440, 4, 16)).toBe(960)
  })
})

describe('the open chats', () => {
  it('says how many fit when there is no room', () => {
    const c = createChats(() => 2)
    c.openPanel('w', 'a')
    c.openPanel('w', 'b')
    expect(c.openPanel('w', 'c')).toEqual({ ok: false, reason: 'At most 2 chats fit on this screen. Close one first.' })
    expect(c.panels).toHaveLength(2)
  })

  it('trim closes the oldest, but never the one in use', () => {
    const c = createChats(() => 4)
    for (const f of ['a', 'b', 'c', 'd']) c.openPanel('w', f)
    c.focusPanel('w', 'a')
    c.trim(2)
    expect(c.panels.map((p) => p.folder)).toEqual(['a', 'd'])
    c.trim(1)
    expect(c.panels.map((p) => p.folder)).toEqual(['a'])
    expect(c.focused?.folder).toBe('a')
  })
})
