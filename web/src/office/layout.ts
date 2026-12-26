// Fits every workspace and every folder on one screen, without scrolling.
// Rooms stand side by side on floors, in workspace order, and the last room
// is the shared lounge. The plan uses the largest scale at which all fit.

// Size of one person's place at scale 1.
const CELL_W = 112
const CELL_H = 114
const WALL = 8
const MIN_ROOM_W = 116
const MAX_ROWS = 12
const MAX_SCALE = 1.6
const SCALE_STEP = 0.02
const STOP_SCALE = 0.12
// Under this scale people are too small to recognise.
export const MIN_SCALE = 0.3
// From this scale on a layout is good enough to stop looking for a better one.
const GOOD_SCALE = 0.42
// Width of one label character (12 px JetBrains Mono, rounded up).
export const CHAR_W = 7.25

export interface Cell {
  x: number // middle
  top: number
  y: number // floor
  w: number
}

export interface Room {
  x: number
  y: number
  w: number
  h: number
  head: number // height of the sign above the first row
  rows: number
  cols: number
  cells: Cell[] // row by row
}

export interface Plan {
  width: number
  height: number
  scale: number
  fits: boolean // false: too many folders for this window
  rooms: Room[] // one per workspace, then the lounge
  band: number // height of the name strip under each row
  shaft: number // width of the lift at the left
}

interface Options {
  head: number
  shaft: number
  band: number
  minCell: number // narrowest place, so names stay readable
  // The lounge shrinks when space is short: the scale under which the next
  // smaller lounge is tried.
  richUntil: number
  midUntil: number
}

interface Packing {
  height: number
  from: [start: number, rows: number][] // for each end index: where its floor starts
}

// pack finds the lowest total height for one scale: which rooms share a
// floor, and how many rows of people each floor has.
function pack(cells: number[], width: number, scale: number, o: Options): Packing {
  const n = cells.length
  const cellW = Math.max(CELL_W * scale, o.minCell)
  const rowH = CELL_H * scale + o.band
  const best = [0]
  const from: [number, number][] = []
  for (let end = 1; end <= n; end++) {
    best[end] = Infinity
    for (let start = end - 1; start >= 0; start--) {
      // The lounge always has its own floor.
      if (best[start] === Infinity || (end === n && start < n - 1)) continue
      for (let rows = 1; rows <= MAX_ROWS; rows++) {
        let w = 0
        let most = 0
        for (let k = start; k < end; k++) {
          w += Math.max(Math.ceil(cells[k] / rows) * cellW, MIN_ROOM_W) + WALL
          most = Math.max(most, cells[k])
        }
        if (w <= width) {
          const h = best[start] + rows * rowH + o.head + WALL
          if (h < best[end] - 0.01) {
            best[end] = h
            from[end] = [start, rows]
          }
          break
        }
        if (rows >= most) break
      }
    }
  }
  return { height: best[n], from }
}

// Seats in the lounge per folder, from roomy to tight. The spare seats let
// people change places when everybody is idle.
const LOUNGES = [
  { share: 1, spare: 4, until: 'richUntil' },
  { share: 0.65, spare: 0, until: 'midUntil' },
  { share: 0.38, spare: 0, until: null },
] as const

function planWith(width: number, height: number, counts: number[], o: Options): Plan {
  const total = counts.reduce((a, b) => a + b, 0)
  const inner = width - o.shaft - WALL
  let scale = MAX_SCALE
  let cells: number[] = []
  let p: Packing = { height: Infinity, from: [] }
  for (const l of LOUNGES) {
    cells = [...counts.map((n) => Math.max(n, 1)), Math.max(2, Math.ceil(total * l.share) + l.spare)]
    for (scale = MAX_SCALE; scale > STOP_SCALE; scale -= SCALE_STEP) {
      p = pack(cells, inner, scale, o)
      if (p.height <= height) break
    }
    if (l.until === null || scale >= o[l.until]) break
  }
  const fits = p.height <= height

  const floors: { start: number; end: number; rows: number }[] = []
  for (let end = cells.length; end > 0; ) {
    const [start, rows] = p.from[end] ?? [end - 1, 1]
    floors.unshift({ start, end, rows })
    end = start
  }

  // Free height makes the rows taller, up to a point; the rest stays on top.
  const cellH = CELL_H * scale + o.band
  const rowCount = floors.reduce((a, f) => a + f.rows, 0)
  const spare = fits ? height - p.height : 0
  const rowH = cellH + Math.min(cellH * 0.38, spare / rowCount)
  const used = rowCount * rowH + floors.length * (o.head + WALL)

  const rooms: Room[] = []
  let y = Math.max(0, height - used)
  for (const f of floors) {
    const cols: number[] = []
    const min: number[] = []
    for (let k = f.start; k < f.end; k++) {
      const c = Math.ceil(cells[k] / f.rows)
      cols.push(c)
      min.push(Math.max(c * Math.max(CELL_W * scale, o.minCell), MIN_ROOM_W) + WALL)
    }
    const stretch = inner / min.reduce((a, b) => a + b, 0)
    const h = f.rows * rowH + o.head
    let x = o.shaft
    cols.forEach((c, i) => {
      const w = min[i] * stretch - WALL
      const cellW = w / c
      const places: Cell[] = []
      for (let r = 0; r < f.rows; r++) {
        for (let q = 0; q < c; q++) {
          const top = y + o.head + r * rowH
          places.push({ x: x + WALL + cellW * (q + 0.5), top, y: top + rowH - o.band, w: cellW })
        }
      }
      rooms[f.start + i] = { x: x + WALL, y, w, h, head: o.head, rows: f.rows, cols: c, cells: places }
      x += w + WALL
    })
    y += h + WALL
  }
  return { width, height, scale, fits: fits && scale >= MIN_SCALE, rooms, band: o.band, shaft: o.shaft }
}

// planOffice places the rooms of folders (the folder names per workspace).
// Names on one line leave more room for the office, so that is tried first.
// Otherwise names get two lines; only when people get too small do the name
// strip and the places shrink.
export function planOffice(width: number, height: number, folders: string[][], phone: boolean): Plan {
  const counts = folders.map((f) => f.length)
  const base = {
    head: phone ? 44 : 30,
    shaft: phone ? 26 : 42,
    richUntil: phone ? 0.62 : 0.72,
    midUntil: phone ? 0.5 : 0.6,
  }
  const oneLine = planWith(width, height, counts, { ...base, band: 21, minCell: 92 })
  const seatW = oneLine.rooms[oneLine.rooms.length - 1].cells[0].w
  const namesFit = folders.every((names, i) =>
    names.every((n) => (n.length + 2) * CHAR_W + 9 <= Math.min(seatW, oneLine.rooms[i].cells[0].w)),
  )
  if (namesFit && oneLine.fits && oneLine.scale >= GOOD_SCALE) return oneLine

  let best: Plan | null = null
  for (const t of [
    { band: 37, minCell: 92 },
    { band: 21, minCell: 92 },
    { band: 21, minCell: 66 },
  ]) {
    const p = planWith(width, height, counts, { ...base, ...t })
    if (!best || p.scale > best.scale * 1.15) best = p
    if (best.scale >= GOOD_SCALE) break
  }
  return best!
}

function cutMiddle(s: string, max: number): string {
  if (s.length <= max) return s
  if (max < 2) return '…'
  return `${s.slice(0, Math.ceil((max - 1) / 2))}…${s.slice(s.length - Math.floor((max - 1) / 2))}`
}

// splitName fits a folder name in a label of chars characters (two of them
// belong to the status icon) and 1 or 2 lines. A long name breaks at a dash
// near its middle; the middle is cut only when it cannot fit.
export function splitName(name: string, chars: number, lines: number): string[] {
  const room = Math.max(1, chars - 2)
  if (name.length <= room) return [name]
  if (lines < 2) return [cutMiddle(name, room)]
  let best: { at: number; longest: number } | null = null
  for (let i = 1; i < name.length; i++) {
    if (name[i - 1] !== '-' || i > room) continue
    const longest = Math.max(i, name.length - i)
    if (!best || longest < best.longest) best = { at: i, longest }
  }
  if (best) return [name.slice(0, best.at), cutMiddle(name.slice(best.at), room)]
  return [cutMiddle(name, room)]
}
