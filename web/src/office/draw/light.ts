// Lamps, screens, particles and confetti. Light is a soft white spot, tinted
// once per colour and added to the picture ("lighter"). The soft edges are
// gradients: Safari has no blur filter for a canvas.
import { along, type World } from '../world'
import { bulbSpots } from './house'

const SPOT = 128
const MAX_PARTICLES = 500
const CONFETTI = ['#ff6d92', '#6ff0c0', '#ffd84d', '#7fb4ff', '#ffffff']

type Shape = 'glow' | 'cone'

function drawSpot(shape: Shape, color: string): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = cv.height = SPOT
  const c = cv.getContext('2d')!
  if (shape === 'glow') {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.25, 'rgba(255,255,255,.5)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = g
    c.fillRect(0, 0, SPOT, SPOT)
  } else {
    // Several cones, each a bit wider: together they have a soft edge.
    const g = c.createLinearGradient(0, 0, 0, SPOT)
    g.addColorStop(0, 'rgba(255,255,255,.12)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = g
    for (let i = 0; i < 8; i++) {
      c.beginPath()
      c.moveTo(56 - i * 1.6, 2)
      c.lineTo(72 + i * 1.6, 2)
      c.lineTo(108 + i * 2.6, 126)
      c.lineTo(20 - i * 2.6, 126)
      c.fill()
    }
  }
  c.globalCompositeOperation = 'source-in'
  c.fillStyle = color
  c.fillRect(0, 0, SPOT, SPOT)
  return cv
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  gravity: number
  age: number
  life: number
  size: number
  turn: number
  color: string
  glow: boolean // a soft spot, else a paper square
}

export interface Light {
  readonly particles: number
  draw(c: CanvasRenderingContext2D, world: World, dt: number, still: boolean): void
}

export function createLight(random: () => number = Math.random): Light {
  const spots = new Map<string, HTMLCanvasElement>()
  let particles: Particle[] = []

  const between = (a: number, b: number) => a + random() * (b - a)

  function spot(shape: Shape, color: string): HTMLCanvasElement {
    const id = shape + color
    let s = spots.get(id)
    if (!s) spots.set(id, (s = drawSpot(shape, color)))
    return s
  }

  function emit(p: Omit<Particle, 'age' | 'turn'>): void {
    if (particles.length < MAX_PARTICLES) particles.push({ ...p, age: 0, turn: between(0, 6) })
  }

  function draw(c: CanvasRenderingContext2D, world: World, dt: number, still: boolean): void {
    const plan = world.plan!
    const s = plan.scale
    const t = still ? 1 : world.time
    const flicker = (seed: number, by: number) => 1 - by + Math.sin(t * 7 + seed * 5) * by * 0.5
    const shine = (shape: Shape, x: number, y: number, w: number, h: number, color: string, alpha: number) => {
      c.globalAlpha = Math.min(1, Math.max(0, alpha))
      c.drawImage(spot(shape, color), x - w / 2, y - h / 2, w, h)
    }

    c.save()
    // Evening: everything a bit darker, so the lights show.
    c.globalAlpha = 0.27
    c.fillStyle = '#060a22'
    c.fillRect(0, 0, plan.width, plan.height)
    c.globalCompositeOperation = 'lighter'

    for (const p of world.people) {
      const desk = world.deskOf(p)
      if (p.status === 'busy') {
        shine('cone', desk.x - 4 * s, desk.y - 52 * s, 120 * s, 124 * s, '#ffe2a8', 0.42 * flicker(p.seed, 0.06))
        shine('glow', desk.x + 32 * s, desk.y - 66 * s, 130 * s, 110 * s, '#6fa8ff', 0.5 * flicker(p.seed, 0.2))
      } else if (p.status === 'attention') {
        shine('glow', desk.x + 20 * s, desk.y - 62 * s, 190 * s, 170 * s, '#ffb21e', still ? 0.6 : 0.45 + 0.3 * Math.sin(t * 5))
      }
      if (p.path.length > 0) continue
      if (!still && p.cheerUntil > 0 && random() < dt * 46) {
        emit({
          x: p.x + between(-8, 8) * s, y: p.y - 96 * s, vx: between(-70, 70) * s, vy: between(-130, -50) * s,
          gravity: 190 * s, life: 1.4, size: between(3, 6) * s, glow: false,
          color: CONFETTI[Math.min(4, Math.floor(random() * 5))],
        })
      }
      if (p.place === 'lounge' && p.status === 'idle') {
        shine('glow', p.x, p.y - 46 * s, 150 * s, 150 * s, '#ffb27a', 0.2)
        if (!still && p.act === 'ramen' && random() < dt * 9) {
          emit({
            x: p.x + between(14, 26) * s, y: p.y - 32 * s, vx: between(-4, 4), vy: -26 * s,
            gravity: 0, life: 1.5, size: 16 * s, color: '#5a5a66', glow: true,
          })
        }
      }
    }

    const lounge = plan.rooms[plan.rooms.length - 1]
    for (let r = 0; r < lounge.rows; r++) {
      const { top, y } = lounge.cells[r * lounge.cols]
      if (y - top <= 70) continue
      bulbSpots(lounge, top).forEach((b, i) =>
        shine('glow', b.x, b.y, 34, 34, b.odd ? '#ffd884' : '#ff9d4a', 0.75 * flicker(i, 0.35)),
      )
      shine('glow', lounge.x + lounge.w / 2, top + 30, lounge.w * 1.1, (y - top) * 1.5, '#ff9a5c', 0.2)
    }

    world.seats.forEach((seat, i) => {
      if (seat.station === 'arcade') {
        shine('glow', seat.cell.x + 32 * s, seat.cell.y - 62 * s, 120 * s, 130 * s, '#c77dff', 0.4 * flicker(i, 0.25))
      } else if (seat.station === 'console' && seat.left && playing(world, i)) {
        const x = (seat.cell.x + world.seats[seat.mate].cell.x) / 2
        shine('glow', x, seat.cell.y - 40 * s, 230 * s, 170 * s, '#86b8ff', 0.42 * flicker(i, 0.3))
      }
    })

    for (const m of world.capsules) {
      const at = along(m, m.at)
      shine('glow', at.x, at.y, 110, 110, '#7fdcff', 0.9)
      for (let i = 0; i < 3; i++) {
        emit({
          x: at.x, y: at.y, vx: between(-40, 40), vy: between(-40, 40),
          gravity: 30, life: 0.7, size: between(6, 14), color: '#7fdcff', glow: true,
        })
      }
    }

    // dust in the warm light of the lounge
    if (!still && random() < dt * 7) {
      emit({
        x: lounge.x + random() * lounge.w, y: lounge.y + lounge.head + random() * (lounge.h - lounge.head),
        vx: between(-6, 6), vy: between(-5, 5), gravity: 0, life: 5, size: between(4, 8), color: '#ffd9a0', glow: true,
      })
    }

    if (still) particles = []
    particles = particles.filter((p) => (p.age += dt) < p.life)
    for (const p of particles) {
      p.vy += p.gravity * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      c.globalAlpha = Math.max(0, Math.sin(Math.min(1, p.age / p.life + 0.15) * Math.PI))
      if (p.glow) {
        c.globalCompositeOperation = 'lighter'
        c.drawImage(spot('glow', p.color), p.x - p.size / 2, p.y - p.size / 2, p.size, p.size)
      } else {
        p.turn += dt * 4
        c.globalCompositeOperation = 'source-over'
        c.save()
        c.translate(p.x, p.y)
        c.rotate(p.turn)
        c.fillStyle = p.color
        c.fillRect(-p.size / 2, -p.size / 2, p.size, p.size)
        c.restore()
      }
    }
    c.restore()
  }

  return {
    get particles() {
      return particles.length
    },
    draw,
  }
}

// playing: somebody sits at the console whose left place is seat i.
export function playing(world: World, i: number): boolean {
  const { mate } = world.seats[i]
  return world.people.some(
    (p) => (p.seat === i || p.seat === mate) && p.status === 'idle' && p.place === 'lounge' && p.path.length === 0,
  )
}
