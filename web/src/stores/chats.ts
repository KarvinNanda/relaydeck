// The open chats of the Office. They follow the same rules as the panels of
// the Panels view, but they are a list of their own: opening a chat never
// changes a panel. How many fit depends on the width of the Office.
import { createPanels, MAX_PANELS } from './panels'

// The least width of the office next to the chats, and of one column of them.
export const SIDE_MIN = 480

// The server never gives a terminal fewer than 60 columns (MIN_COLS in
// TerminalPanel.vue). A character of the terminal font is 0.6 em wide; the
// rest is the padding and scrollbar of a terminal and the gaps of the grid.
export function pairWidth(font: number): number {
  const one = 60 * 0.6 * font + 28
  return Math.round(2 * one + 24)
}

export function sideFits(area: number): boolean {
  return area >= 2 * SIDE_MIN
}

export function chatLimit(area: number, font: number, phone: boolean): number {
  if (phone || !sideFits(area)) return 1
  return area >= pairWidth(font) + SIDE_MIN ? MAX_PANELS : 2
}

// sideWidth is the width of Side: one column for one or two chats, two columns
// for more. The office always keeps SIDE_MIN.
export function sideWidth(area: number, count: number, font: number): number {
  const want = count <= 2 ? Math.max(area * 0.44, SIDE_MIN) : Math.max(area * 0.62, pairWidth(font))
  return Math.min(want, area - SIDE_MIN)
}

export function createChats(limit: () => number) {
  const list = createPanels(limit, (n) => `At most ${n} chats fit on this screen. Close one first.`)
  return Object.assign(list, {
    // trim closes the oldest chats until max are left, but not the one in use.
    trim(max: number): void {
      while (list.panels.length > max) {
        const f = list.focused
        const old = list.panels.find((p) => p.ws !== f?.ws || p.folder !== f.folder)
        if (!old) return
        list.closePanel(old.ws, old.folder)
      }
    },
  })
}
