// What a person wears on the upper body, drawn over the plain torso. The
// origin is the hip and the torso reaches about 28 units up.
import type { Look, Outfit } from './look'
import { shade, type Pen } from './pen'

const SHORT_SLEEVES: Outfit[] = ['jersey', 'hawaii', 'batik', 'apron', 'tank']

export function hasShortSleeves(look: Look): boolean {
  return SHORT_SLEEVES.includes(look.outfit)
}

// The colour of the shirt under an overall, vest or apron.
export function torsoColor(look: Look): string {
  if (look.outfit === 'overall') return '#fbf4e4'
  if (look.outfit === 'apron') return '#6b7288'
  return look.top
}

export function sleeveColor(look: Look): string {
  if (look.outfit === 'tank') return look.skin
  if (look.outfit === 'vest') return '#eef1f6'
  return torsoColor(look)
}

type Wear = (p: Pen, look: Look, f: number, dark: string, flip: number) => void

const SIDES = [-1, 1] as const

// neck draws an open collar: a triangle that points down.
function neck(p: Pen, f: number, color: string, tip = -13, half = 5.5): void {
  p.c.fillStyle = color
  p.c.beginPath()
  p.c.moveTo(f - half, -29)
  p.c.lineTo(f + half, -29)
  p.c.lineTo(f, tip)
  p.c.fill()
}

// Parts that hang outside the torso, drawn before it is clipped.
const LOOSE: Partial<Record<Outfit, Wear>> = {
  dress(p, look, _f, dark) {
    const { c } = p
    c.fillStyle = look.top
    c.beginPath()
    c.moveTo(-10, -9)
    c.lineTo(10, -9)
    c.lineTo(16, 11)
    c.quadraticCurveTo(0, 15, -16, 11)
    c.fill()
    p.line([[-10.5, -8.5], [10.5, -8.5]], dark, 2.4)
  },
  lab(p, look, f) {
    p.box(-13, -10, 26, 20, 4, look.top)
    p.box(f - 3, -27, 6, 37, 1, '#5aa7c9')
    p.line([[f - 3.5, -27], [f - 3.5, 9]], '#c3cbdb', 1.4)
    p.line([[f + 3.5, -27], [f + 3.5, 9]], '#c3cbdb', 1.4)
    p.box(f > 0 ? -9 : 4, -18, 5, 5, 1, '#d5dbe8')
  },
  kimono(p, look) {
    p.box(-12.5, -8, 25, 16, 3, look.top)
  },
}

// flowers and batik share the same staggered grid of small marks.
function printed(p: Pen, f: number, dark: string, mark: (x: number, y: number, odd: boolean) => void): void {
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 4; col++) mark(-9 + col * 6.5 + (row % 2) * 3, -26 + row * 6.5, (row + col) % 2 === 1)
  }
  p.line([[f, -28], [f, 4]], dark, 1)
}

const WEAR: Partial<Record<Outfit, Wear>> = {
  hoodie(p, _look, f, dark) {
    p.line([[-7, -23], [7, -23]], dark, 6)
    for (const s of SIDES) p.line([[f + s * 3, -20], [f + s * 3, -13]], '#fff', 1.3)
    p.box(f - 6, -9, 12, 7, 3, dark)
  },
  turtle(p, _look, f, dark) {
    p.box(f - 7, -31, 14, 7, 3, dark)
    for (let y = -20; y < 2; y += 5) p.line([[-12, y], [12, y]], 'rgba(120,90,50,.16)', 1.2)
  },
  stripes(p) {
    for (let y = -25; y < 4; y += 6.5) p.box(-12, y, 24, 3, 0, '#f7f3ea')
  },
  flannel(p, _look, f) {
    p.c.globalAlpha = 0.4
    for (let x = -10; x < 12; x += 6) p.box(x, -30, 2, 34, 0, '#1c1a24')
    for (let y = -26; y < 4; y += 6) p.box(-12, y, 24, 2, 0, '#1c1a24')
    p.c.globalAlpha = 1
    neck(p, f, '#f1ebdf', -19, 5)
    p.line([[f, -19], [f, 4]], '#f1ebdf', 1)
  },
  jersey(p, _look, f, _dark, flip) {
    p.box(-12, -4, 24, 3, 0, '#fff')
    p.group(() => {
      p.c.translate(f, -13)
      p.c.scale(flip, 1) // the number stays readable on a mirrored person
      p.c.fillStyle = '#fff'
      p.c.font = '800 11px ui-sans-serif, system-ui'
      p.c.textAlign = 'center'
      p.c.textBaseline = 'middle'
      p.c.fillText('10', 0, 0)
    })
  },
  blazer(p, _look, f, dark) {
    neck(p, f, '#fff', -9, 6)
    p.line([[f, -26], [f, -12]], '#d3413c', 3)
    p.line([[f - 6, -28], [f, -9]], dark, 2.2)
    p.line([[f + 6, -28], [f, -9]], dark, 2.2)
    p.line([[f, -9], [f, 4]], dark, 1.4)
    p.oval(f + 2.5, -4, 1, 1, '#e8c35a')
  },
  overall(p, look, f) {
    p.box(-12, -11, 24, 16, 0, look.pants)
    p.box(f - 7, -19, 14, 10, 2, look.pants)
    for (const s of SIDES) {
      p.line([[f + s * 5.5, -18], [f + s * 7, -29]], look.pants, 2.6)
      p.oval(f + s * 5.5, -17, 1.3, 1.3, '#ffe08a')
    }
    p.box(f - 3.5, -15, 7, 5, 1, shade(look.pants, 1.25))
  },
  hawaii(p, _look, f, dark) {
    printed(p, f, dark, (x, y, odd) => {
      for (let i = 0; i < 5; i++) {
        const a = i * 1.257
        p.oval(x + Math.cos(a) * 1.7, y + Math.sin(a) * 1.7, 1.2, 1.2, odd ? '#ffe9a8' : '#7fe0c8')
      }
      p.oval(x, y, 0.9, 0.9, '#fff')
    })
  },
  batik(p, _look, f, dark) {
    printed(p, f, dark, (x, y) => {
      p.group(() => {
        p.c.translate(x, y)
        p.c.rotate(Math.PI / 4)
        p.box(-1.9, -1.9, 3.8, 3.8, 0.6, '#e3b566')
        p.box(-0.8, -0.8, 1.6, 1.6, 0, '#3a2114')
      })
    })
  },
  jacket(p, _look, f, dark) {
    neck(p, f, '#dfe5f0', -17, 5)
    p.line([[f, -18], [f, 4]], '#c9ced8', 1.5)
    p.box(-12, -1, 24, 4, 0, dark)
    p.line([[f - 6, -28], [f - 2, -19]], dark, 2.6)
    p.line([[f + 6, -28], [f + 2, -19]], dark, 2.6)
  },
  puffer(p, look, f, dark) {
    for (let y = -20; y < 4; y += 6.5) p.line([[-12, y], [0, y + 1.5], [12, y]], dark, 1.7)
    p.box(f - 8, -31, 16, 7, 3, shade(look.top, 1.12))
  },
  kimono(p, look, f) {
    neck(p, f, look.skin, -19, 4.5)
    p.line([[f - 6, -29], [f + 3, -13]], '#f4efe4', 2.8)
    p.line([[f + 6, -29], [f - 3, -13]], '#f4efe4', 2.8)
    p.box(-12, -11, 24, 6.5, 0, '#d3413c')
    p.box(f - 2.5, -10, 5, 4.5, 1, '#ffd36b')
  },
  vest(p, _look, f, dark) {
    neck(p, f, '#fff', -15, 6)
    p.line([[f - 6, -28], [f, -15]], dark, 1.6)
    p.line([[f + 6, -28], [f, -15]], dark, 1.6)
    for (let y = -12; y < 4; y += 5) {
      for (let x = -10; x < 12; x += 5) p.box(x, y, 2, 2, 0.5, 'rgba(255,255,255,.28)')
    }
  },
  apron(p, look, f, dark) {
    p.box(-12, -30, 24, 36, 0, '#6b7288')
    p.box(f - 8, -20, 16, 26, 3, look.top)
    p.line([[f - 7, -19], [f - 5, -29]], look.top, 2)
    p.line([[f + 7, -19], [f + 5, -29]], look.top, 2)
    p.box(f - 4.5, -9, 9, 5, 1.5, dark)
  },
  tank(p, look, f) {
    const { c } = p
    neck(p, f, look.skin, -23, 6)
    p.line([[-11, -26], [-8, -28]], look.skin, 5)
    p.line([[11, -26], [8, -28]], look.skin, 5)
    // a lightning bolt
    c.fillStyle = '#34d0c0'
    c.beginPath()
    c.moveTo(f + 2, -19)
    c.lineTo(f - 3, -11)
    c.lineTo(f, -11)
    c.lineTo(f - 1, -5)
    c.lineTo(f + 4, -13)
    c.lineTo(f + 1, -13)
    c.fill()
  },
}

// facing: -1 looks left, 0 at the viewer, 1 right. flip is -1 when the whole
// person is mirrored.
export function clothes(p: Pen, look: Look, hip: readonly [number, number], lean: number, facing: number, flip: number): void {
  const { c } = p
  const f = facing * 4
  const dark = shade(look.top, 0.76)
  p.group(() => {
    c.translate(hip[0], hip[1])
    c.rotate(lean)
    LOOSE[look.outfit]?.(p, look, f, dark, flip)
    c.beginPath()
    c.roundRect(-11.5, -28.5, 23, 31.5, 10)
    c.clip()
    WEAR[look.outfit]?.(p, look, f, dark, flip)
  })
}
