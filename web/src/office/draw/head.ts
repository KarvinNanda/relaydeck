// The head of a person: face, hair, hats, beards and glasses. The origin is
// the middle of the head.
import type { Extra, Look } from './look'
import { shade, type Pen } from './pen'

export interface Face {
  facing: number // -1 left, 0 at the viewer, 1 right
  tilt?: number
  down?: number // looks down by this many units
  eyes?: 'open' | 'closed' | 'happy'
  mouth?: 'smile' | 'open'
  worried?: boolean
}

const R = 19
const SIDES = [-1, 1] as const
const INK = '#2a1c1a'

function behind(p: Pen, look: Look, k: number): void {
  const { oval, box } = p
  const h = look.hairColor
  switch (look.hair) {
    case 'hijab':
      oval(0, 2, R + 4.5, R + 4.5, look.scarf)
      box(-17, 8, 34, 17, 9, look.scarf)
      break
    case 'long':
      box(-R - 1.5, -8, (R + 1.5) * 2, 37, 13, h)
      break
    case 'bob':
      box(-R - 2.5, -12, (R + 2.5) * 2, 29, 12, h)
      break
    case 'bun':
      oval(-k * 4, -R - 5, 8.5, 7.5, h)
      break
    case 'afro':
      oval(0, -7, R + 10, R + 7, h)
      break
    case 'wavy':
      for (const s of SIDES) for (let i = 0; i < 4; i++) oval(s * (R - 1 + (i % 2) * 2), -3 + i * 8, 6.5, 7, h)
      break
    case 'pigtails':
      for (const s of SIDES) {
        oval(s * (R + 6), -5, 8, 10, h, s * 0.3)
        oval(s * (R + 1), -9, 3, 3, '#ffe08a')
      }
      break
    case 'braids':
      for (const s of SIDES) {
        for (let i = 0; i < 4; i++) oval(s * (R - 1), 4 + i * 7.5, 4.6, 4.8, h)
        oval(s * (R - 1), 33, 3, 3, '#ffd36b')
      }
      break
    case 'mohawk':
      for (let i = 0; i < 6; i++) {
        const a = Math.PI * (1.2 + i * 0.12)
        oval(Math.cos(a) * (R + 2) - k * 2, Math.sin(a) * (R + 5), 6, 8.5, h, a + Math.PI / 2)
      }
      break
    case 'topknot':
      oval(-k * 3, -R - 6, 6.5, 7.5, h)
      box(-4 - k * 3, -R - 2, 8, 3.4, 1.4, '#d3413c')
      break
  }
}

function eyes(p: Pen, look: Look, face: Face, f: number, k: number, y: number, blink: boolean): void {
  const { c } = p
  const brow = look.hair === 'beanie' || look.hair === 'bald' ? '#5a4636' : shade(look.hairColor, 0.9)
  for (const s of SIDES) {
    const x = f + s * 7 * (1 - Math.abs(k) * 0.14)
    if (Math.abs(x) > 17) continue // the far eye of a turned head
    p.oval(x + s * 3.4, y + 7, 3.4, 2.1, 'rgba(226,96,84,.28)')
    c.strokeStyle = INK
    c.lineCap = 'round'
    if (face.eyes === 'happy') {
      c.lineWidth = 2
      c.beginPath()
      c.arc(x, y + 1.5, 3, 3.5, 5.93)
      c.stroke()
    } else if (face.eyes === 'closed' || blink) {
      c.lineWidth = 1.9
      c.beginPath()
      c.arc(x, y - 1, 3, 0.4, 2.74)
      c.stroke()
    } else {
      p.oval(x, y, 2.3, 3.1, INK)
      p.oval(x + 0.8, y - 1.1, 0.85, 0.95, '#fff')
    }
    p.line([[x - 2.6, y - 7], [x + 2.6, y - 7 + (face.worried ? s * 1.4 : 0)]], brow, 1.7)
  }
}

function noseAndMouth(p: Pen, look: Look, face: Face, f: number, k: number, y: number): void {
  const { c } = p
  p.oval(f + k * 1.5, y + 4, 1.9, 1.5, shade(look.skin, 0.86))
  if (face.mouth === 'open') {
    p.oval(f, y + 9.5, 2.2, 2.6, '#7c2f2c')
    return
  }
  c.strokeStyle = '#7c2f2c'
  c.lineWidth = 1.7
  c.lineCap = 'round'
  c.beginPath()
  c.arc(f, y + 7.2, 3.2, 0.35, 2.79)
  c.stroke()
}

type Draw = (p: Pen, look: Look, at: { f: number; k: number; y: number; down: number }) => void

// jaw follows the lower half of the head.
function jaw(p: Pen): void {
  p.c.beginPath()
  p.c.arc(0, 0, R - 0.4, 0.3, 2.84)
}

const ON_SKIN: Partial<Record<Extra, Draw>> = {
  stubble(p) {
    p.c.globalAlpha = 0.16
    p.c.fillStyle = '#1c1420'
    jaw(p)
    p.c.fill()
    p.c.globalAlpha = 1
  },
  longbeard(p, _look, { f, down }) {
    const { c } = p
    c.fillStyle = '#efece4'
    c.beginPath()
    c.moveTo(-R + 1.5, 6)
    c.quadraticCurveTo(-R + 1, 30, f, 34)
    c.quadraticCurveTo(R - 1, 30, R - 1.5, 6)
    c.quadraticCurveTo(f + 6, 14, f, 8 + down)
    c.quadraticCurveTo(f - 6, 14, -R + 1.5, 6)
    c.fill()
  },
  goatee(p, look, { f, down }) {
    p.oval(f, 16 + down * 0.5, 4, 3.6, look.hairColor)
  },
  freckles(p, look, { f, y }) {
    for (const s of SIDES) {
      for (let i = 0; i < 3; i++) p.oval(f + s * (7 + i * 2.2), y + 6 + (i % 2) * 2, 0.8, 0.8, shade(look.skin, 0.68))
    }
  },
  beard(p, look, { f, down }) {
    p.c.fillStyle = look.hairColor
    jaw(p)
    p.c.quadraticCurveTo(f * 0.8, 23 + down, Math.cos(0.3) * (R - 0.4), Math.sin(0.3) * (R - 0.4))
    p.c.fill()
  },
}

function lenses(p: Pen, at: { f: number; k: number; y: number }, color: string, width: number, lens: (x: number, y: number) => void): void {
  p.c.strokeStyle = color
  p.c.lineWidth = width
  for (const s of SIDES) {
    p.c.beginPath()
    lens(at.f + s * 7 * (1 - Math.abs(at.k) * 0.14), at.y)
    p.c.stroke()
  }
}

const OVER_FACE: Partial<Record<Extra, Draw>> = {
  mustache(p, look, { f, y }) {
    const { c } = p
    c.fillStyle = look.hairColor
    c.beginPath()
    c.moveTo(f, y + 5.5)
    c.quadraticCurveTo(f + 5, y + 4, f + 9, y + 9)
    c.quadraticCurveTo(f + 4, y + 9.5, f, y + 8)
    c.quadraticCurveTo(f - 4, y + 9.5, f - 9, y + 9)
    c.quadraticCurveTo(f - 5, y + 4, f, y + 5.5)
    c.fill()
  },
  earring(p, _look, { k }) {
    if (Math.abs(k) < 0.95) p.oval((k >= 0 ? -R + 1 : R - 1) - k * 3, 8, 1.7, 1.7, '#ffd84d')
  },
  shades(p, _look, { f, k, y }) {
    const gap = 7 * (1 - Math.abs(k) * 0.14)
    for (const s of SIDES) p.box(f + s * gap - 5.6, y - 4.5, 11.2, 8.5, 3.4, '#14161f')
    p.line([[f - 2, y - 3], [f + 2, y - 3]], '#14161f', 2)
    for (const s of SIDES) p.line([[f + s * gap - 3, y - 2], [f + s * gap - 0.5, y - 2]], '#7f8bb0', 1.3)
  },
  square(p, _look, at) {
    lenses(p, at, '#1c1f2b', 1.9, (x, y) => p.c.roundRect(x - 5.4, y - 4.6, 10.8, 8.8, 1.6))
    p.line([[at.f - 1.8, at.y - 1], [at.f + 1.8, at.y - 1]], '#1c1f2b', 1.6)
  },
  round(p, _look, at) {
    lenses(p, at, '#d8a83c', 1.5, (x, y) => p.c.arc(x, y, 5.9, 0, Math.PI * 2))
    p.line([[at.f - 1.4, at.y], [at.f + 1.4, at.y]], '#d8a83c', 1.4)
  },
  glasses(p, _look, at) {
    lenses(p, at, '#1c1f2b', 1.5, (x, y) => p.c.arc(x, y, 5.4, 0, Math.PI * 2))
    p.line([[at.f - 1.8, at.y], [at.f + 1.8, at.y]], '#1c1f2b', 1.5)
  },
}

// fringe is the hair on top of the head down to the forehead.
function fringe(p: Pen, f: number, edge: number, color: string): void {
  const { c } = p
  c.fillStyle = color
  c.beginPath()
  c.moveTo(-R - 1, edge + 4)
  c.arc(0, -1, R + 1.2, Math.PI * 0.98, Math.PI * 2.02)
  c.quadraticCurveTo(R - 3, edge - 3, f + 6, edge - 4)
  c.quadraticCurveTo(f - 2, edge - 8, f - 9, edge - 3)
  c.quadraticCurveTo(-R + 3, edge - 3, -R - 1, edge + 4)
  c.fill()
}

function sideburns(p: Pen, color: string, height: number): void {
  p.c.fillStyle = color
  p.c.fillRect(-R - 0.5, -7, 4, height)
  p.c.fillRect(R - 3.5, -7, 4, height)
}

function hat(p: Pen, look: Look, f: number, k: number): void {
  const { c } = p
  const dark = shade(look.hat, 0.75)
  if (look.hair === 'cap') sideburns(p, look.hairColor, 8)
  c.fillStyle = look.hat
  c.beginPath()
  c.arc(0, -3, R + 1.8, Math.PI, Math.PI * 2)
  c.closePath()
  c.fill()
  if (look.hair === 'cap') {
    p.box(k < 0 ? -24 + f : -2 + f, -7.5, 26, 5, 2.5, dark)
    p.oval(0, -23.5, 2.2, 1.6, dark)
  } else {
    p.box(-R - 2.5, -9, (R + 2.5) * 2, 8, 4, dark)
    p.oval(0, -25, 4.6, 4.6, '#f2ede2')
  }
}

function bucketHat(p: Pen, look: Look): void {
  const { c } = p
  sideburns(p, look.hairColor, 9)
  c.fillStyle = look.hat
  c.beginPath()
  c.moveTo(-15, -8)
  c.lineTo(-12, -25)
  c.quadraticCurveTo(0, -29, 12, -25)
  c.lineTo(15, -8)
  c.fill()
  c.beginPath()
  c.moveTo(-15, -12)
  c.lineTo(15, -12)
  c.lineTo(R + 7, -4)
  c.quadraticCurveTo(0, -10, -R - 7, -4)
  c.fill()
  p.line([[-14, -13], [14, -13]], shade(look.hat, 0.72), 2.4)
}

function scarf(p: Pen, look: Look, f: number): void {
  const { c } = p
  c.strokeStyle = look.scarf
  c.lineWidth = 6
  c.beginPath()
  c.ellipse(f * 0.45, 1, R - 1.5, R - 0.5, 0, 0, Math.PI * 2)
  c.stroke()
  c.strokeStyle = shade(look.scarf, 0.86)
  c.lineWidth = 1.2
  c.beginPath()
  c.arc(f * 0.45, 3, R + 1, 0.5, 1.5)
  c.stroke()
}

function front(p: Pen, look: Look, f: number, k: number): void {
  const { c } = p
  const h = look.hairColor
  switch (look.hair) {
    case 'hijab':
      return scarf(p, look, f)
    case 'cap':
    case 'beanie':
      return hat(p, look, f, k)
    case 'bucket':
      return bucketHat(p, look)
    case 'bald':
      return
    case 'mohawk':
    case 'buzz':
      c.globalAlpha = look.hair === 'buzz' ? 0.75 : 0.3
      fringe(p, f, -8, look.hair === 'buzz' ? h : '#17302f')
      c.globalAlpha = 1
      return
  }
  fringe(p, f, look.hair === 'side' ? -5 : look.hair === 'afro' ? -8 : -6, h)
  if (look.hair === 'spiky') {
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (1.1 + i * 0.16)
      c.fillStyle = h
      c.beginPath()
      c.moveTo(Math.cos(a - 0.2) * (R - 1), Math.sin(a - 0.2) * (R - 1))
      c.lineTo(Math.cos(a + 0.06) * (R + 12), Math.sin(a + 0.06) * (R + 11))
      c.lineTo(Math.cos(a + 0.24) * (R - 1), Math.sin(a + 0.24) * (R - 1))
      c.fill()
    }
  }
  if (look.hair === 'beret') {
    p.oval(3, -17, 21, 9, look.hat, -0.16)
    p.oval(6, -26, 1.8, 2.4, look.hat)
  }
  if (look.hair === 'neat') p.line([[-7, -18], [-3, -8]], shade(h, 2.2), 1.2)
  if (look.hair === 'side') p.oval(4 + k * 3, -17, 15, 7, h, -0.18)
  if (['short', 'side', 'neat', 'spiky', 'beret', 'topknot'].includes(look.hair)) sideburns(p, h, 9)
  c.globalAlpha = 0.35 // a soft shine
  p.oval(-6, -15.5, 5, 1.7, shade(h, 1.35), -0.35)
  c.globalAlpha = 1
}

function headphones(p: Pen, look: Look, k: number): void {
  const { c } = p
  c.strokeStyle = '#20242f'
  c.lineWidth = 3.4
  c.beginPath()
  c.arc(0, -1, R + 3, Math.PI * 1.03, Math.PI * 1.97)
  c.stroke()
  for (const x of Math.abs(k) > 0.5 ? [-k * 7] : [-R - 1, R + 1]) {
    p.box(x - 4, -6, 8, 14, 4, '#20242f')
    p.box(x - 2, -3, 4, 8, 2, look.top)
  }
}

// t only drives the blinking.
export function head(p: Pen, look: Look, x: number, y: number, face: Face, t: number): void {
  const { c } = p
  const k = face.facing
  const f = k * 6.5
  const down = face.down ?? 0
  const at = { f, k, y: 1 + down, down }
  p.group(() => {
    c.translate(x, y)
    c.rotate(face.tilt ?? 0)
    behind(p, look, k)
    if (look.hair !== 'hijab') {
      if (k < 0.5) p.oval(R - 1 - k * 3, 2, 3.8, 5, look.skin)
      if (k > -0.5) p.oval(-R + 1 - k * 3, 2, 3.8, 5, look.skin)
    }
    p.oval(0, 0, R, R - 0.6, look.skin)
    eyes(p, look, face, f, k, at.y, t % 4.1 < 0.12)
    for (const e of look.extras) ON_SKIN[e]?.(p, look, at)
    noseAndMouth(p, look, face, f, k, at.y)
    for (const e of look.extras) OVER_FACE[e]?.(p, look, at)
    front(p, look, f, k)
    if (look.extras.includes('phones')) headphones(p, look, k)
  })
}
