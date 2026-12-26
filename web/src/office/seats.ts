// The places in the lounge of one plan. Two places next to each other can
// share a sofa, a console, a ping pong table or a bar table.
import type { Cell, Plan } from './layout'
import { PAIRS, SINGLES, type Station } from './stations'

export interface Seat {
  station: Station
  cell: Cell
  left: boolean // the left place of a pair, or a single place
  mate: number // index of the other place, -1 for a single place
  gap: number // half the distance to the other place, in drawing units
}

export function loungeSeats(plan: Plan): Seat[] {
  const room = plan.rooms[plan.rooms.length - 1]
  const seats: Seat[] = []
  let pairs = 0
  let singles = 0
  for (let r = 0; r < room.rows; r++) {
    for (let q = 0; q < room.cols; ) {
      const cell = room.cells[r * room.cols + q]
      // About three pairs for five single places.
      if (room.cols - q > 1 && singles > pairs * 1.6) {
        const station = PAIRS[pairs++ % PAIRS.length]
        const next = room.cells[r * room.cols + q + 1]
        const gap = cell.w / 2 / plan.scale
        const i = seats.length
        seats.push({ station, cell, left: true, mate: i + 1, gap }, { station, cell: next, left: false, mate: i, gap })
        q += 2
      } else {
        seats.push({ station: SINGLES[singles++ % SINGLES.length], cell, left: true, mate: -1, gap: 0 })
        q += 1
      }
    }
  }
  return seats
}
