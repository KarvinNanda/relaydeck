// The still part of the picture: the building, the rooms, their walls and the
// lounge furniture. It is drawn once per layout and copied on every frame.
import type { Cell, Plan, Room } from '../layout'
import type { Seat } from '../seats'
import { furniture, LOUNGE, type Theme } from './furniture'
import { shade, type Pen } from './pen'

const { max, min, round } = Math
const BUILDING = '#59627f'

// at draws in the units of a person, with the origin at x, y on the screen.
export function at(p: Pen, x: number, y: number, scale: number, draw: () => void): void {
  p.group(() => {
    p.c.translate(x, y)
    p.c.scale(scale, scale)
    draw()
  })
}

export interface HouseRoom {
  theme: Theme
  folders: number
}

export function house(p: Pen, plan: Plan, rooms: readonly HouseRoom[], seats: readonly Seat[]): void {
  p.box(0, 0, plan.width, plan.height, 0, BUILDING)
  lift(p, plan)
  plan.rooms.forEach((room, i) => {
    const lounge = i === rooms.length
    const theme = lounge ? LOUNGE : rooms[i].theme
    walls(p, plan, room, theme, lounge)
    tubes(p, plan, room)
    const used = lounge ? room.cells.length : rooms[i].folders
    room.cells.slice(0, used).forEach((cell, k) =>
      at(p, cell.x, cell.y, plan.scale, () => (lounge ? loungeWall(p, plan, cell, k) : officeWall(p, plan, cell, k + i))),
    )
  })
  for (const s of seats) {
    if (!s.left) continue
    const x = s.mate < 0 ? s.cell.x : (s.cell.x + seats[s.mate].cell.x) / 2
    at(p, x, s.cell.y, plan.scale, () => furniture(p, s.station, s.gap))
  }
}

function lift(p: Pen, { shaft, height }: Plan): void {
  p.box(4, 2, shaft - 6, height - 6, 4, '#1a2036')
  for (const x of [10, shaft - 8]) p.line([[x, 4], [x, height - 6]], '#3a4468', 1.4)
}

// The glass tubes under the ceiling: a message travels through them.
export function tubeY(cell: Cell): number {
  return cell.top + 7
}

function tubes(p: Pen, plan: Plan, room: Room): void {
  for (let r = 0; r < room.rows; r++) {
    const y = tubeY(room.cells[r * room.cols])
    const right = room.x + room.w - 6
    p.line([[plan.shaft / 2, y], [right, y]], 'rgba(200,222,255,.16)', 6)
    p.line([[room.x, y - 1.5], [right, y - 1.5]], 'rgba(235,245,255,.28)', 1.2)
  }
}

function walls(p: Pen, plan: Plan, room: Room, theme: Theme, lounge: boolean): void {
  const { c } = p
  const s = plan.scale
  p.group(() => {
    c.beginPath()
    c.roundRect(room.x, room.y + 2, room.w, room.h - 2, 4)
    c.clip()
    p.box(room.x, room.y, room.w, room.h, 0, theme.wall)
    p.box(room.x, room.y, room.w, room.head - 2, 0, shade(theme.dark, 0.72))
    for (let r = 0; r < room.rows; r++) {
      const { top, y } = room.cells[r * room.cols]
      const floorH = 11 * s
      const skirt = min(20, 17 * s)
      if (!lounge) {
        for (let q = 1; q < room.cols; q++) {
          p.box(room.x + (room.w / room.cols) * q - 0.7, top, 1.4, y - top, 0, theme.panel)
        }
      }
      p.box(room.x, y - floorH - skirt, room.w, skirt, 0, lounge ? '#6d4a44' : theme.panel)
      p.box(room.x, y - floorH - skirt - 1.6, room.w, 1.6, 0, shade(theme.color, 0.6))
      p.box(room.x, y - floorH, room.w, floorH + 4, 0, lounge ? '#a87850' : shade(theme.dark, 1.75))
      if (lounge) for (let x = 0; x < room.w; x += 30 * s) p.box(room.x + x, y - floorH, 1, floorH + 4, 0, '#8f6340')
      p.box(room.x, y + 4, room.w, plan.band, 0, '#1b2030') // behind the names
      p.box(room.x, y + 3, room.w, 2, 0, lounge ? '#7d5636' : shade(theme.dark, 1.1))
      if (r > 0) p.box(room.x, top - 1, room.w, 2, 0, BUILDING)
      if (lounge && y - top > 70) bulbs(p, room, top)
    }
  })
  // a door to the lift on every row
  for (let r = 0; r < room.rows; r++) {
    const { top, y } = room.cells[r * room.cols]
    const h = max(0, min(78 * s, y - top - 6))
    p.box(room.x - 7, y + 4 - h, 6, h, 1, '#a9d4f2')
    p.box(room.x - 3, y + 4 - h * 0.5, 1.6, h * 0.13, 0.6, '#2b3247')
  }
}

// Where the light bulbs of the lounge hang; the light effect uses it too.
export function bulbSpots(room: Room, top: number): { x: number; y: number; odd: boolean; cord: number }[] {
  const cords = max(3, round(room.w / 150))
  const out = []
  for (let cord = 0; cord < cords; cord++) {
    for (let i = 1; i < 6; i++) {
      const u = i / 6
      out.push({ x: room.x + (room.w * (cord + u)) / cords, y: top + 16 + 26 * u * (1 - u), odd: i % 2 === 1, cord })
    }
  }
  return out
}

function bulbs(p: Pen, room: Room, top: number): void {
  const { c } = p
  const cords = max(3, round(room.w / 150))
  c.strokeStyle = '#2a2036'
  c.lineWidth = 1.2
  for (let k = 0; k < cords; k++) {
    const a = room.x + (room.w * k) / cords
    const b = room.x + (room.w * (k + 1)) / cords
    c.beginPath()
    c.moveTo(a, top + 13)
    c.quadraticCurveTo((a + b) / 2, top + 26, b, top + 13)
    c.stroke()
  }
  for (const s of bulbSpots(room, top)) {
    p.oval(s.x, s.y, 5, 5, 'rgba(255,214,120,.18)')
    p.oval(s.x, s.y, 2.1, 2.1, s.odd ? '#ffe09a' : '#ffb45c')
  }
}

// ---- what hangs on the walls, above a person ----

function cityWindow(p: Pen, x: number, y: number, w: number, h: number, n: number): void {
  const sky = p.c.createLinearGradient(0, y, 0, y + h)
  sky.addColorStop(0, '#1c2a5e')
  sky.addColorStop(1, '#6b5a9a')
  p.box(x, y, w, h, 1, sky)
  const houses = max(4, round(w / 7))
  for (let i = 0; i < houses; i++) {
    const tall = h * (0.25 + ((i * 7 + n * 3) % 11) / 18)
    p.box(x + (i * w) / houses, y + h - tall, w / houses + 0.5, tall, 0, '#141b3d')
    if ((i + n) % 2) p.box(x + ((i + 0.35) * w) / houses, y + h - tall * 0.7, 2, 2, 0, '#ffd884')
  }
}

function officeWall(p: Pen, plan: Plan, cell: Cell, n: number): void {
  const s = plan.scale
  if (s < 0.5) return // too small to see
  const room = (cell.y - cell.top) / s
  p.box(-17, -room + 14 / s, 34, 3, 1.5, '#8f9bbd') // the lamp
  if (room < 122) return
  const y = -room + 20
  p.group(() => {
    p.c.translate(0, y)
    p.c.scale(1, min(1, (room - 103) / 30))
    switch (n % 4) {
      case 0: // a whiteboard
        p.box(6, 0, 46, 25, 2, '#eef2f8')
        ;['#4a86e0', '#e2483f', '#3f9f6c'].forEach((c, i) => p.box(10, 5 + i * 6, 14 + ((i * 9 + n) % 19), 2, 1, c))
        p.box(6, 25, 46, 2, 1, '#9aa5c2')
        break
      case 1:
        cityWindow(p, 4, -2, 50, 28, n)
        break
      case 2: // sticky notes
        for (let i = 0; i < 8; i++) {
          const c = ['#ffe08a', '#ff9fb5', '#9fe0c0', '#a9c8ff'][(i * 3 + n) % 4]
          p.box(8 + (i % 4) * 11, i > 3 ? 12 : 0, 9, 9, 1, c)
        }
        break
      default: // a clock
        p.oval(30, 11, 12, 12, '#eef2f8')
        p.oval(30, 11, 10, 10, '#fff')
        p.line([[30, 11], [30, 4]], '#2b3247', 1.6)
        p.line([[30, 11], [35, 13]], '#2b3247', 1.6)
    }
  })
}

function loungeWall(p: Pen, plan: Plan, cell: Cell, n: number): void {
  const room = (cell.y - cell.top) / plan.scale
  if (plan.scale < 0.5 || room < 112) return
  const y = -room + 26
  switch (n % 4) {
    case 0:
      cityWindow(p, -30, y, 60, 27, n)
      break
    case 1: // a book shelf
      p.box(-24, y + 24, 48, 3, 1, '#a9794f')
      for (let i = 0; i < 7; i++) {
        const h = 12 + ((i * 5 + n) % 9)
        p.box(-21 + i * 6, y + 24 - h, 4.6, h, 1, ['#e8735a', '#5aa2ff', '#f2c14e', '#6cc08b', '#b48be8'][(i + n) % 5])
      }
      break
    case 2: // darts
      ;[
        [14, '#20242f'], [12, '#f1ead8'], [9, '#d3413c'], [6, '#f1ead8'], [2.4, '#2f9e5f'],
      ].forEach(([r, c]) => p.oval(0, y + 13, Number(r), Number(r), String(c)))
      p.line([[2, y + 11], [9, y + 5]], '#ffd84d', 1.6)
      break
    default: // a picture of the sea
      p.box(-22, y, 44, 26, 2, '#d9bd95')
      p.box(-19.5, y + 2.5, 39, 21, 1, '#ff8f6a')
      p.oval(8, y + 10, 5, 5, '#fff3cf')
      p.box(-19.5, y + 17, 39, 6.5, 0, '#3f6f9e')
  }
}
