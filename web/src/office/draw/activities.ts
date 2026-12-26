// What people do: at the desk, on their feet, and in the lounge.
import type { Activity, Station } from '../stations'
import type { Look } from './look'
import { person, type Pose } from './person'
import { shade, type Pen, type Point } from './pen'

const { sin, abs, max, floor, min, PI } = Math

export interface Moment {
  t: number // seconds since the office opened
  seed: number // differs per person, so nobody moves in step
}

const PASTEL = '#c9d5ff'
const PINK = '#ff6d92'
const GOLD = '#ffe08a'

// ---- small props ----

function phone(p: Pen, x: number, y: number, m: Moment, turn = 0): void {
  const { c } = p
  const q = m.t + m.seed
  const n = floor(q / 2.7)
  const slide = min(1, (q % 2.7) / 0.25)
  const picture = (i: number, dy: number) => {
    p.box(-4, -7.5 + dy, 8, 15, 1, `hsl(${(((i * 67 + floor(m.seed * 50)) % 360) + 360) % 360} 75% 62%)`)
    p.oval(0, -1 + dy, 2, 2, '#fff')
  }
  p.group(() => {
    c.translate(x, y)
    c.rotate(turn)
    p.box(-5, -8.5, 10, 17, 2, '#12141c')
    c.beginPath()
    c.rect(-4, -7.5, 8, 15)
    c.clip()
    picture(n - 1, -slide * 15)
    picture(n, (1 - slide) * 15)
  })
}

type Mark = 'heart' | 'note' | 'z'

// Two marks that rise and fade, one after the other.
function marks(p: Pen, kind: Mark, x: number, y: number, m: Moment, color: string): void {
  const { c } = p
  for (let i = 0; i < 2; i++) {
    const u = ((m.t + m.seed) * 0.42 + i * 0.5) % 1
    p.group(() => {
      c.globalAlpha = sin(u * PI)
      c.translate(x + sin(u * 6) * 3, y - u * 17)
      c.fillStyle = color
      if (kind === 'heart') {
        c.scale(0.5, 0.5)
        c.beginPath()
        c.moveTo(0, 8)
        c.bezierCurveTo(-15, -3, -8, -13, 0, -6)
        c.bezierCurveTo(8, -13, 15, -3, 0, 8)
        c.fill()
      } else if (kind === 'note') {
        p.oval(-2, 3, 3.4, 2.6, color, -0.3)
        c.fillRect(0.4, -8, 1.6, 11)
        c.fillRect(0.4, -8, 6, 2.4)
      } else {
        c.font = `700 ${9 + u * 5}px ui-sans-serif, system-ui`
        c.fillText('z', 0, 0)
      }
    })
  }
}

function speech(p: Pen, x: number, y: number, q: number): void {
  const { c } = p
  p.box(x - 14, y - 9, 28, 16, 8, '#fff')
  c.beginPath()
  c.moveTo(x - 6, y + 5)
  c.lineTo(x - 9, y + 12)
  c.lineTo(x + 1, y + 6)
  c.fill()
  for (let i = 0; i < 3; i++) p.oval(x - 7 + i * 7, y - 1 - max(0, sin(q * 7 - i * 0.9)) * 2.4, 2, 2, '#39405a')
}

// ---- at the desk ----

export type DeskPose = 'work' | 'wait' | 'asleep' | 'phone'

export function atDesk(p: Pen, look: Look, kind: DeskPose, m: Moment): void {
  const q = m.t + m.seed
  const base = { hip: [-24, -29] as Point, facing: 0.85, footL: [-9, 0] as Point, footR: [-2, 0] as Point }
  switch (kind) {
    case 'work':
      person(p, look, {
        ...base,
        lean: 0.1 + sin(q * 0.8) * 0.03,
        tilt: sin(q * 0.9) * 0.04,
        handL: [8 + sin(q * 21) * 1.5, -50 + sin(q * 19) * 1.3],
        handR: [3 + sin(q * 17) * 1.5, -50 + sin(q * 23) * 1.3],
      }, q)
      break
    case 'wait':
      person(p, look, {
        ...base, lean: -0.12, facing: 0, eyes: 'closed', mouth: 'open',
        handL: [-37, -88], handR: [-11, -88], elbows: [1, 1],
      }, q)
      break
    case 'asleep':
      person(p, look, {
        ...base, lean: 0.92, facing: 0.9, eyes: 'closed', tilt: 0.35, headX: 1, headY: 3,
        handL: [10, -49], handR: [4, -49], footL: [-12, 0], footR: [-4, 0],
      }, q)
      marks(p, 'z', 4, -86, m, PASTEL)
      break
    case 'phone': // feet on the desk
      person(p, look, {
        hip: [-25, -28], lean: -0.32, facing: 0.6, down: 3, headX: 4,
        handL: [-14, -50], handR: [-17, -46], footL: [5, -46], footR: [13, -46], toe: -1.1, knee: -1,
        hold: () => phone(p, -11, -53, m, 0.15),
      }, q)
  }
}

// ---- on their feet ----

export type StandPose = 'wave' | 'cheer' | 'walk' | 'hurry'

export function onFeet(p: Pen, look: Look, kind: StandPose, dir: number, m: Moment): void {
  const q = m.t + m.seed
  if (kind === 'wave') {
    const b = -abs(sin(q * 5)) * 3
    person(p, look, {
      hip: [0, -31 + b], worried: true, mouth: 'open', knee: 1, elbows: [1, 1],
      handL: [-13, -27 + b], handR: [23 + sin(q * 9) * 4, -73 + b], footL: [-6, 0], footR: [6, 0],
    }, q)
    return
  }
  if (kind === 'cheer') {
    const b = -abs(sin(q * 7)) * 9
    const arm = sin(q * 10) * 2
    person(p, look, {
      hip: [0, -31 + b], eyes: 'happy',
      handL: [-20 + arm, -80 + b], handR: [20 - arm, -80 + b], footL: [-7, b * 0.7], footR: [7, b * 0.7],
    }, q)
    return
  }
  const pace = kind === 'hurry' ? 17 : 10
  const a = sin(q * pace) * 11
  const b = -abs(sin(q * pace)) * 1.6
  person(p, look, {
    hip: [0, -30 + b], lean: 0.07 * dir, facing: 0.85 * dir,
    handL: [-a * 0.9 + dir * 3, -36 + b], handR: [a * 0.9 + dir * 3, -36 + b],
    footL: [a, -max(0, sin(q * pace + 1.3)) * 6], footR: [-a, -max(0, sin(q * pace + PI + 1.3)) * 6],
  }, q)
}

// ---- in the lounge ----

export interface Spot {
  station: Station
  left: boolean // the left place of a pair (or a single place)
  mate: boolean // an idle person sits at the other place
  gap: number // half the distance to that person
  flip: number // -1 when the person is drawn mirrored
}

type Act = (p: Pen, look: Look, m: Moment, q: number, spot: Spot) => void

// A sleeping person under a blanket, lying along the x axis.
const nap: Act = (p, look, m, q) => {
  const { c } = p
  p.group(() => {
    c.translate(36, -37)
    c.rotate(-PI / 2)
    person(p, look, {
      hip: [0, -31], facing: 0.75, eyes: 'closed',
      handL: [9, -41], handR: [8, -37], footL: [-1, 0], footR: [2, 0],
    }, q)
  })
  p.group(() => {
    c.translate(0, -22)
    c.scale(1, 1 + sin(q * 1.5) * 0.02) // breathing
    p.box(-13, -28, 63, 31, 9, shade(look.outfit === 'lab' ? '#8d9ac0' : look.top, 0.9))
    p.box(-13, -28, 63, 7, 4, '#f3eee4')
  })
  marks(p, 'z', -24, -62, m, PASTEL)
}

const ACTS: Record<Activity, Act> = {
  nap,
  bag(p, look, m, q, spot) {
    p.group(() => {
      p.c.translate(0, 22)
      p.box(-56, -27, 108, 6, 3, '#5b6488')
      p.box(-52, -33, 27, 9, 4, '#fff')
      nap(p, look, m, q, spot)
    })
  },
  bedphone(p, look, m, q) {
    p.group(() => {
      p.c.translate(36, -37)
      p.c.rotate(-PI / 2)
      person(p, look, {
        hip: [0, -31], facing: 0.9, headX: 1, knee: 1,
        handL: [21, -57], handR: [20, -62 - max(0, sin(q * 2.3)) * 2], footL: [0, 0], footR: [4, -9],
        hold: () => phone(p, 24, -62, m, 0.1),
      }, q)
    })
    marks(p, 'heart', -6, -72, m, PINK)
  },
  // Two people take turns: one talks for 3 s, the other listens.
  chat(p, look, m, q, spot) {
    const talks = floor((m.t + (spot.left ? 0 : 3)) / 3) % 2 === 0
    const mouth = talks && sin(q * 9) > 0 ? 'open' : 'smile'
    const pose: Pose =
      spot.station === 'sofa'
        ? {
            hip: [0, -27], facing: 0.6, mouth, tilt: sin(q * 1.3) * 0.05,
            handL: talks ? [14 + sin(q * 5) * 3, -50 + sin(q * 6) * 4] : [6, -31],
            handR: talks ? [8, -44] : [-3, -31], footL: [-5, 0], footR: [9, 0],
          }
        : {
            hip: [0, -31], facing: 0.85, mouth, knee: -1, tilt: talks ? sin(q * 2) * 0.05 : sin(q * 4) * 0.05,
            eyes: !talks && sin(q * 0.9) > 0.3 ? 'happy' : 'open',
            handL: talks ? [15 + sin(q * 5) * 3, -52 + sin(q * 6) * 5] : [11, -40],
            handR: talks ? [10, -45] : [4, -37], footL: [-6, 0], footR: [6, 0],
          }
    person(p, look, pose, q, spot.flip)
    if (talks) speech(p, 16, -106, q)
  },
  drink(p, look, _m, q) {
    const sip = max(0, sin(q)) ** 2 * 16
    person(p, look, {
      hip: [0, -31], facing: 0.5, down: 2, elbows: [-1, 1],
      handL: [-10, -43], handR: [10, -46 - sip], footL: [-6, 0], footR: [6, 0],
      front: () => p.box(6, -52 - sip, 8, 9, 2, '#fff'),
    }, q)
  },
  pong(p, look, m, q, spot) {
    const turn = (m.t * 1.5) % 2 // 0 to 1: the ball flies right, 1 to 2: back
    const near = spot.left ? min(turn, 2 - turn) : abs(turn - 1)
    const swing = spot.mate ? max(0, 1 - near * 5) : max(0, sin(q * 6)) * 0.4
    person(p, look, {
      hip: [0, -30], lean: 0.13, facing: 0.85, mouth: sin(q) > 0.7 ? 'open' : 'smile',
      handL: [9, -36], handR: [25 + swing * 5, -42 - swing * 9], footL: [-9, 0], footR: [8, 0],
      front: () =>
        p.group(() => {
          p.c.translate(28 + swing * 5, -46 - swing * 9)
          p.c.rotate(0.7)
          p.oval(0, -4, 5.5, 7, '#e2483f')
          p.box(-1.2, 2, 2.4, 6, 1, '#c79a62')
        }),
    }, q, spot.flip)
    if (spot.mate && spot.left) {
      const u = turn < 1 ? turn : 2 - turn
      p.oval(22 + u * (spot.gap * 2 - 44), -50 - abs(sin((turn % 1) * PI * 1.45 + 0.45)) * 15, 2.6, 2.6, '#fff')
    }
    if (!spot.mate) p.oval(24, -64 - abs(sin(q * 6)) * 20, 2.6, 2.6, '#fff')
  },
  game(p, look, _m, q, spot) {
    person(p, look, {
      hip: [-3, -19], lean: sin(q * 1.8) * 0.13, facing: 0.85,
      eyes: sin(q * 0.5) > 0.8 ? 'happy' : 'open', mouth: sin(q * 0.7) > 0.6 ? 'open' : 'smile',
      handL: [17, -34], handR: [13, -33], footL: [20, 0], footR: [27, 0],
      hold: () => p.box(8, -37, 14, 7, 3.5, '#eef1f7'),
    }, q, spot.flip)
  },
  arcade(p, look, m, q) {
    const { c } = p
    person(p, look, {
      hip: [-14, -31], lean: 0.08 + sin(q * 2) * 0.04, facing: 0.85, mouth: sin(q) > 0.6 ? 'open' : 'smile',
      handL: [14, -50 + sin(q * 13) * 1.5], handR: [9 + sin(q * 17) * 2, -50], footL: [-19, 0], footR: [-9, 0],
    }, q)
    p.group(() => {
      c.beginPath()
      c.rect(18, -71, 28, 23)
      c.clip()
      const ship = sin(m.t * 3) * 9
      for (let i = 0; i < 8; i++) {
        p.box(20 + (i % 4) * 7 + sin(m.t * 2) * 2, -69 + floor(i / 4) * 6, 4, 3.4, 1, i % 3 ? '#6ff0c0' : PINK)
      }
      p.box(30 + ship, -52, 6, 2.4, 1, GOLD)
      p.box(32 + ship, -52 - ((m.t * 26) % 16), 1.4, 4, 0, '#fff')
    })
  },
  tiktok(p, look, m, q, spot) {
    p.group(() => {
      p.c.translate(14, 0)
      const swipe = max(0, sin(q * 2.3)) * 3
      person(p, look, {
        hip: [-14, -27], down: 4, tilt: 0.05, knee: 1,
        handL: [-22, -43], handR: [-7, -43 - swipe], footL: [-22, 0], footR: [-6 + sin(q * 2) * 1.2, 0],
        hold: () => phone(p, -14.5, -45, m),
      }, q, spot.flip)
      marks(p, 'heart', 9, -60, m, PINK)
    })
  },
  coffee(p, look, _m, q, spot) {
    p.group(() => {
      p.c.translate(14, 0)
      const sip = max(0, sin(q * 0.8)) ** 2
      const x = -3 - sip * 8
      const y = -41 - sip * 16
      person(p, look, {
        hip: [-14, -27], eyes: sip > 0.5 ? 'closed' : 'open', knee: 1,
        handL: [-29, -27], handR: [x, y], footL: [-22, 0], footR: [-6, 0],
        front: () => {
          p.box(x - 5, y - 7, 10, 10, 2, '#fff')
          p.line([[x + 5, y - 5], [x + 8.5, y - 2], [x + 5, y + 1]], '#fff', 2)
        },
      }, q, spot.flip)
    })
  },
  guitar(p, look, m, q) {
    person(p, look, {
      hip: [0, -23], down: 2, tilt: sin(q * 2) * 0.07, eyes: 'closed', knee: 1,
      handL: [-22, -42], handR: [8 + sin(q * 8) * 2, -31 + sin(q * 8) * 3], footL: [-10, 0], footR: [10, 0],
      hold: () =>
        p.group(() => {
          p.c.translate(3, -31)
          p.c.rotate(-0.35)
          p.box(-44, -3, 36, 5, 2, '#5a3421')
          p.box(-50, -4.5, 9, 8, 2, '#3a2114')
          p.oval(4, 0, 13, 11, '#d08a45')
          p.oval(-7, 0, 9, 8.5, '#d08a45')
          p.oval(-1, 0, 4, 4, '#3a2114')
        }),
    }, q)
    marks(p, 'note', 22, -56, m, GOLD)
  },
  ramen(p, look, m, q) {
    const u = (sin(q * 3) + 1) / 2
    person(p, look, {
      hip: [-18, -13], lean: 0.12, facing: 0.6, mouth: u > 0.6 ? 'open' : 'smile', knee: -1,
      handL: [9, -24], handR: [9 - u * 10, -25 - u * 19], footL: [-2, 0], footR: [4, -1],
      front: () => p.line([[10 - u * 10, -27 - u * 19], [15 - u * 9, -20 - u * 17]], '#d9a26a', 1.6),
    }, q)
    p.box(10, -28, 20, 10, 5, '#d8503f')
    p.box(10, -28, 20, 3, 1.5, '#f0c46a')
    for (let i = 0; i < 2; i++) {
      const v = (m.t * 0.6 + i * 0.5 + m.seed) % 1
      p.c.globalAlpha = (1 - v) * 0.7
      p.line([[17 + i * 6, -31 - v * 9], [18 + i * 6 + sin(v * 8) * 2, -35 - v * 9]], '#fff', 1.5)
      p.c.globalAlpha = 1
    }
  },
  dance(p, look, m, q) {
    const u = sin(q * 5)
    const b = -abs(u) * 4
    person(p, look, {
      hip: [u * 4, -30 + b], lean: u * 0.13, tilt: -u * 0.14, eyes: 'happy', knee: u > 0 ? 1 : -1,
      handL: [-19, -56 + u * 17 + b], handR: [19, -56 - u * 17 + b],
      footL: [-8, -max(0, u) * 5], footR: [8, -max(0, -u) * 5],
    }, q)
    marks(p, 'note', 26, -62, m, GOLD)
  },
  lift(p, look, _m, q) {
    const u = (sin(q * 2.6) + 1) / 2
    const left = -36 - u * 22
    const right = -36 - (1 - u) * 22
    const dumbbell = (x: number, y: number) => {
      p.line([[x - 8, y], [x + 8, y]], '#cfd6e4', 2.6)
      for (const s of [-10, 5]) p.box(x + s, y - 6, 5, 12, 2, '#2a2f3f')
    }
    person(p, look, {
      hip: [0, -31], worried: true, elbows: [1, 1],
      handL: [-19, left], handR: [19, right], footL: [-9, 0], footR: [9, 0],
      front: () => {
        dumbbell(-19, left)
        dumbbell(19, right)
      },
    }, q)
  },
  run(p, look, _m, q) {
    const w = sin(q * 12) * 12
    const b = -abs(sin(q * 12)) * 2.5
    p.group(() => {
      p.c.translate(-6, -9)
      person(p, look, {
        hip: [0, -30 + b], lean: 0.14, facing: 0.85,
        handL: [9 - w * 0.6, -42 + b], handR: [8 + w * 0.6, -42 + b],
        footL: [w, -max(0, sin(q * 12 + 1.3)) * 8], footR: [-w, -max(0, sin(q * 12 + PI + 1.3)) * 8],
      }, q)
    })
  },
}

export function inLounge(p: Pen, look: Look, act: Activity, spot: Spot, m: Moment): void {
  ACTS[act](p, look, m, m.t + m.seed, spot)
}
