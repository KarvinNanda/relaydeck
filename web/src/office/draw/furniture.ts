// Desks, chairs and everything in the lounge. The origin is the floor in the
// middle of a place; a pair of places shares one piece of furniture.
import type { Station } from '../stations'
import type { Status } from '../status'
import { shade, type Pen } from './pen'

export interface Theme {
  color: string
  wall: string
  panel: string // lower wall and joints
  dark: string // floor and sign
}

export type ShapeName = 'diamond' | 'triangle' | 'star' | 'heart' | 'hexagon' | 'drop' | 'bolt' | 'moon'

// A workspace has a colour and a shape, so nobody has to tell colours apart.
export interface RoomTheme extends Theme {
  shape: ShapeName
}

// The colours also stay apart with a colour blindness, the first three most of
// all: see colours.test.ts before you change one.
export const THEMES: readonly RoomTheme[] = [
  { shape: 'diamond', color: '#6aa8ff', wall: '#2b4469', panel: '#223b5e', dark: '#162b4a' },
  { shape: 'triangle', color: '#ef6c05', wall: '#623721', panel: '#572e17', dark: '#44200c' },
  { shape: 'star', color: '#e7e8c2', wall: '#454536', panel: '#3b3c2d', dark: '#2c2c1f' },
  { shape: 'heart', color: '#b38c97', wall: '#4f3e43', panel: '#46353a', dark: '#35272b' },
  { shape: 'hexagon', color: '#a4d8fe', wall: '#314756', panel: '#283d4c', dark: '#1b2e3b' },
  { shape: 'drop', color: '#b2ff6a', wall: '#354b22', panel: '#2c4219', dark: '#1f320e' },
  { shape: 'bolt', color: '#f572da', wall: '#5b3452', panel: '#512b48', dark: '#3e1e37' },
  { shape: 'moon', color: '#35dcab', wall: '#114f3c', panel: '#024633', dark: '#003426' },
]
export const LOUNGE: Theme = { color: '#ffb27a', wall: '#4b3c5c', panel: '#433552', dark: '#2f2540' }

export function themeOf(n: number): RoomTheme {
  return THEMES[n % THEMES.length]
}

const { floor, sin } = Math
const BLACK = '#1d2130'
const CODE = ['#7ee787', '#79c0ff', '#ffa657', '#d2a8ff', '#dfe7f5']

// The screen shows the status, also from far away.
function screen(p: Pen, status: Status, t: number, seed: number): void {
  const x = 14.5
  const y = -78.5
  const w = 35
  const h = 24
  switch (status) {
    case 'stopped':
      p.box(x, y, w, h, 2, '#121726')
      return
    case 'busy': {
      p.box(x, y, w, h, 2, '#0b1326')
      const first = floor(t * 4 + seed * 9)
      for (let i = 0; i < 5; i++) {
        const v = ((i + first) * 7919) % 97
        const from = x + 2.5 + (v % 4) * 2.4
        p.box(from, y + 3 + i * 4.1, 6 + (v % 9), 2, 1, CODE[v % 5])
        p.box(from + 8 + (v % 9), y + 3 + i * 4.1, 3 + (v % 7), 2, 1, CODE[(v + 2) % 5])
      }
      return
    }
    case 'attention': {
      const on = floor(t * 2.4) % 2 === 1
      const ink = on ? '#2a1c00' : '#FBBF24'
      p.box(x, y, w, h, 2, on ? '#FBBF24' : '#6a4a08')
      p.box(x + 15.5, y + 4, 4, 10, 1, ink)
      p.box(x + 15.5, y + 16.5, 4, 4, 1, ink)
      return
    }
    case 'starting':
      p.box(x, y, w, h, 2, '#0b1326')
      p.box(x + 6, y + 10, 23, 4, 2, '#33406a')
      p.box(x + 6, y + 10, 23 * ((t * 0.9) % 1), 4, 2, '#fff')
      return
    case 'idle': {
      const sky = p.c.createLinearGradient(0, y, 0, y + h)
      sky.addColorStop(0, '#28407c')
      sky.addColorStop(1, '#8a62ac')
      p.box(x, y, w, h, 2, sky)
      p.oval(x + 26, y + 7, 3, 3, '#ffe9b0')
    }
  }
}

export function desk(p: Pen, theme: Theme, status: Status, odd: boolean, t: number, seed: number): void {
  const off = status === 'stopped'
  const leg = off ? '#40384a' : '#8d6743'
  p.box(-2, -45, 56, 5, 2, off ? '#54495c' : '#c08f60')
  p.box(3, -40, 4, 40, 1, leg)
  p.box(46, -40, 4, 40, 1, leg)
  p.box(33, -40, 15, 17, 2, off ? '#4a4154' : '#a37a50')
  p.box(38, -33, 5, 2, 1, off ? '#6a6076' : '#ecd9b8')
  p.box(29, -53, 5, 9, 1, BLACK)
  p.box(23, -47, 17, 2.6, 1.3, BLACK)
  p.box(12, -81, 40, 29, 3.5, BLACK)
  screen(p, status, t, seed)
  p.box(1, -47.4, 15, 2.6, 1.2, off ? '#6b7288' : '#e4e9f5')
  if (odd) {
    p.box(47, -52, 6, 7, 1.4, theme.color) // a mug
  } else {
    p.box(46, -51, 7, 6, 1.4, '#c9724a') // a plant
    p.oval(49.5, -55, 5, 5, off ? '#35624e' : '#55b981')
  }
}

export function chair(p: Pen, theme: Theme, off: boolean): void {
  const k = shade(theme.color, off ? 0.42 : 0.72)
  p.box(-41, -60, 6, 34, 3, k)
  p.box(-39, -26, 31, 6, 3, k)
  p.box(-26, -20, 3.6, 12, 1, '#454c66')
  p.line([[-35, -2], [-24, -7], [-13, -2]], '#454c66', 3.4)
}

type Piece = (p: Pen, gap: number) => void

// gap is half the distance between the two places of a pair.
const PIECES: Record<Station, Piece> = {
  sofa(p, gap) {
    const w = gap + 34
    p.box(-w, -47, w * 2, 38, 11, '#3f7f86')
    p.box(-w + 6, -23, w * 2 - 12, 17, 6, '#55a0a6')
    p.box(-w - 6, -33, 15, 29, 7, '#37707a')
    p.box(w - 9, -33, 15, 29, 7, '#37707a')
    p.box(-9, -41, 18, 18, 4, '#ffd36b')
    for (const x of [-w, w - 6]) p.box(x, -5, 6, 5, 1, '#241d30')
  },
  console(p, gap) {
    p.box(-24, -17, 48, 17, 3, '#6b4a3a')
    p.box(-31, -62, 62, 43, 4, '#171a24')
    p.box(-3, -20, 6, 4, 0, '#171a24')
    for (const s of [-1, 1]) {
      const c = s < 0 ? '#e2684f' : '#5b8be0'
      p.oval(s * gap, -10, 25, 11, c)
      p.oval(s * (gap + 11), -19, 13, 14, c)
    }
  },
  pong(p, gap) {
    const w = Math.max(14, gap - 24)
    p.box(-w, -45, w * 2, 5, 2, '#2b8a7a')
    p.box(-w, -45, w * 2, 1.6, 1, '#d8fff4')
    for (const x of [-w + 7, w - 11]) p.box(x, -40, 4, 40, 1, '#39405a')
    p.box(-1.2, -54, 2.4, 10, 0, '#eef3ff')
  },
  talk(p, gap) {
    const w = Math.max(14, gap - 36)
    p.box(-w, -46, w * 2, 5, 2.5, '#c08f60')
    p.box(-3, -41, 6, 38, 1, '#4a4f66')
    p.oval(0, -2, 15, 3.4, '#4a4f66')
    p.box(-w + 5, -53, 6, 7, 1.5, '#fff')
    p.box(w - 11, -53, 6, 7, 1.5, '#ffd36b')
  },
  arcade(p) {
    p.box(14, -88, 36, 88, 4, '#7a3fa8')
    p.box(17, -72, 30, 25, 2, '#10131f')
    p.box(17, -85, 30, 9, 2, '#ffd84d')
    p.box(9, -46, 32, 7, 2, '#a05fd0')
    p.oval(15, -47, 2, 2, '#ff5a5a')
    p.oval(21, -47, 2, 2, '#5affc0')
    p.box(22, -32, 18, 20, 2, '#5b2d80')
  },
  bed(p) {
    p.box(-56, -46, 6, 46, 3, '#7c5237')
    p.box(-54, -16, 106, 11, 3, '#8d6042')
    p.box(-52, -27, 102, 13, 5, '#f3eee4')
    p.box(-49, -33, 28, 10, 5, '#fff')
    p.box(46, -20, 6, 20, 3, '#7c5237')
  },
  stool(p) {
    p.box(-10, -20, 20, 5, 2.5, '#b57a48')
    p.line([[-6, -16], [-9, -1]], '#8a5a34', 3)
    p.line([[6, -16], [9, -1]], '#8a5a34', 3)
    p.box(27, -32, 20, 32, 3, '#23273a') // an amplifier
    p.oval(37, -20, 6.5, 6.5, '#4a5173')
    p.oval(37, -20, 2.5, 2.5, '#23273a')
    p.oval(37, -8, 3.6, 3.6, '#4a5173')
  },
  table(p) {
    p.oval(6, -1, 42, 4, shade(LOUNGE.color, 0.75))
    p.box(2, -19, 44, 5, 2.5, '#a56d42')
    p.box(20, -15, 7, 14, 2, '#7c4c2e')
    p.oval(-20, -4, 17, 5, '#ffcf6b')
  },
  rug(p) {
    p.oval(0, -1, 42, 4.5, shade(LOUNGE.color, 0.8))
    p.oval(0, -1, 29, 3, shade(LOUNGE.color, 1.05))
    p.box(32, -7, 17, 3, 1.5, '#cfd6e4')
    for (const x of [31, 45]) p.box(x, -10, 5, 9, 2, '#2a2f3f')
  },
  treadmill(p) {
    p.box(-38, -9, 74, 8, 4, '#2a2f3f')
    p.box(-34, -10, 62, 3, 1.5, '#6a7290')
    p.line([[30, -7], [37, -52]], '#c4cad6', 3.4)
    p.box(28, -60, 17, 11, 3, '#20242f')
    p.box(31, -57, 11, 4, 1, '#6ff0c0')
    p.line([[36, -44], [24, -43]], '#c4cad6', 3)
  },
}

export function furniture(p: Pen, station: Station, gap: number): void {
  PIECES[station](p, gap)
}

// The racing game on the console TV, with one half per player.
export function consoleGame(p: Pen, t: number): void {
  const { c } = p
  p.group(() => {
    c.beginPath()
    c.rect(-28, -59, 56, 37)
    c.clip()
    for (const side of [0, 1]) {
      const x = side ? 0 : -28
      p.box(x, -59, 28, 37, 0, side ? '#8fd0ff' : '#ffc58a')
      p.box(x, -42, 28, 20, 0, '#4b5168')
      for (let i = 0; i < 4; i++) {
        const u = (t * 1.6 + i / 4 + side * 0.13) % 1
        p.box(x + 13 - u * 2, -42 + u * 20, 2 + u * 4, 2 + u * 3, 0, '#fff')
      }
      const car = x + 14 + sin(t * (2.1 + side * 0.4) + side * 2) * 7
      p.box(car - 5, -31, 10, 6, 2, side ? '#3f6fe0' : '#e2483f')
      p.box(car - 3, -34, 6, 4, 1.5, '#20242f')
    }
    p.box(-0.7, -59, 1.4, 37, 0, '#171a24')
  })
}
