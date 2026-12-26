import { describe, expect, it } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes'

// The real xterm.js with the addon that TerminalPanel loads. There is no
// open(): the parser and the buffer need no canvas.
async function screen(bytes: string, graphemes = true) {
  const term = new Terminal({ cols: 60, rows: 4, allowProposedApi: true })
  if (graphemes) term.loadAddon(new UnicodeGraphemesAddon())
  term.reset() // the panel resets xterm before each replay
  await new Promise<void>((done) => term.write(bytes, done))
  const buf = term.buffer.active
  const out = { row: buf.getLine(0)!.translateToString(true), x: buf.cursorX }
  term.dispose()
  return out
}

describe('terminal character width', () => {
  // Claude Code counts every one of these as 2 columns.
  it.each(['✅', '❌', '🚀', '⚠️', '1️⃣', '👍🏽', '🇮🇩', '👨‍👩‍👧', '日'])('%s takes 2 columns', async (s) => {
    expect((await screen(s)).x).toBe(2)
  })

  it.each(['─', '●', '⏺', '✻', '❯', 'é'])('%s takes 1 column', async (s) => {
    expect((await screen(s)).x).toBe(1)
  })

  // Claude Code draws a row once, then moves the cursor to a column and
  // rewrites only the cells that changed. This is what a scroll sends.
  const scroll = '- ✅ Ringan, dan velcro' + '\r\x1b[3G❌\x1b[6GStok hanya ada di\x1b[K'

  it('leaves no old letters behind when a row with emoji is partly redrawn', async () => {
    expect((await screen(scroll)).row).toBe('- ❌ Stok hanya ada di')
  })

  // If this fails, xterm's default table changed and the addon may no
  // longer be needed.
  it('garbles the same bytes with the default width table', async () => {
    expect((await screen(scroll, false)).row).toBe('- ❌ RStok hanya ada di')
  })
})
