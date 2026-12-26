import { describe, expect, it } from 'vitest'
import { Terminal } from '@xterm/xterm'
import stringWidth from 'string-width'
import { Recolor } from './termcolors'
import { useClaudeWidths } from './termwidth'

// The real xterm.js. There is no open(): the parser and the buffer need no
// canvas.
function open(rows = 4, scrollback = 0, claude = true): Terminal {
  const term = new Terminal({ cols: 60, rows, scrollback, allowProposedApi: true })
  if (claude) useClaudeWidths(term)
  term.reset() // the panel resets xterm before each replay
  return term
}
const write = (term: Terminal, s: string) => new Promise<void>((done) => term.write(s, done))
const row = (term: Terminal, y = 0) => term.buffer.active.getLine(y)!.translateToString(true)

// widths returns the columns each text takes: one text per line, then an "X"
// after a color code, so the X never joins the text before it.
async function widths(texts: string[]): Promise<number[]> {
  const out: number[] = []
  for (let i = 0; i < texts.length; i += 4000) {
    const part = texts.slice(i, i + 4000)
    const term = open(4, 5000)
    await write(term, part.map((s) => `${s}\x1b[0mX\r\n`).join(''))
    part.forEach((_, y) => {
      const line = term.buffer.active.getLine(y)!
      let x = 0
      while (x < 60 && line.getCell(x)!.getChars() !== 'X') x++
      out.push(x)
    })
    term.dispose()
  }
  return out
}

// chars lists the assigned characters that match re. Han and Hangul blocks
// are sampled: thousands of characters with one width.
function chars(re: RegExp): string[] {
  const out: string[] = []
  for (let c = 0xa0; c < 0xe01f0; c++) {
    if (c === 0x3500) c = 0x4d00
    if (c === 0x4f00) c = 0x9f00
    if (c === 0xad00) c = 0xd700
    if (c === 0xd800) c = 0xf900 // surrogates, private use
    if (c === 0x20100) c = 0xe0000
    const s = String.fromCodePoint(c)
    if (re.test(s)) out.push(s)
  }
  return out
}
const hex = (s: string) => `U+${s.codePointAt(0)!.toString(16).toUpperCase()}`

// Claude Code counts columns like the string-width package (measured in its
// input box, 2.1.358). When a string-width update knows newer characters,
// these tests fail until get-east-asian-width is updated too.
describe('character widths match Claude Code', () => {
  it('every visible character', async () => {
    const list = chars(/[\p{L}\p{N}\p{P}\p{S}]/u)
    expect(list.length).toBeGreaterThan(20000)
    const got = await widths(list)
    // Hangul fillers: invisible letters that no reply uses.
    const skip = new Set(['\u115f', '\u1160', '\u3164', '\uffa0'])
    expect(list.filter((s, i) => got[i] !== stringWidth(s) && !skip.has(s)).map(hex)).toEqual([])
  })

  it('every invisible character and combining mark inside a word', async () => {
    // Not covered: Hangul fillers, Arabic number signs (visible format
    // characters), and U+FE0F after a plain letter, which is not an emoji.
    const list = chars(/[\p{M}\p{Default_Ignorable_Code_Point}]/u).filter((s) => !/[\u115f\u1160\u3164\uffa0]|\ufe0f/.test(s))
    const got = await widths(list.map((s) => `a${s}b`))
    expect(list.filter((s, i) => got[i] !== stringWidth(`a${s}b`)).map(hex)).toEqual([])
  })

  it.each([
    '✅', '❌', '⚠️', '⚠', '✔️', '1️⃣', '🥹', '🩵', '🫶', '🫠', '☰', '🇮🇩', '🇦', '👍🏽', '👨‍👩‍👧', '🧑‍💻', '❤️‍🔥', '🏴‍☠️',
    '🫱🏻‍🫲🏿', '日本', '한국', 'ｶﾞ', 'ที่นี่', 'नमस्ते', 'हिन्दी', 'e\u0301', 'ko\u00adma', 'a\u200bb', '⏺', '─', '❯',
  ])('%s', async (s) => {
    expect(await widths([s])).toEqual([stringWidth(s)])
  })
})

describe('partial redraw', () => {
  // Claude Code draws a row once, then moves the cursor to a column and
  // rewrites only the cells that changed. This is what a scroll sends.
  const redraw = (from: string, to: string) => `- ${from} Ringan, dan velcro\r\x1b[3G${to}\x1b[6GStok hanya ada di\x1b[K`

  it.each([['✅', '❌'], ['🥹', '🩵'], ['☰', '🫶']])('%s to %s leaves no old letters behind', async (from, to) => {
    const term = open()
    await write(term, redraw(from, to))
    expect(row(term)).toBe(`- ${to} Stok hanya ada di`)
  })

  // If this fails, xterm's default table changed and termwidth.ts may no
  // longer be needed.
  it('garbles the same bytes with the default width table', async () => {
    const term = open(4, 0, false)
    await write(term, redraw('✅', '❌'))
    expect(row(term)).toBe('- ❌ RStok hanya ada di')
  })

  it('draws the same when the socket cuts the output at any byte', async () => {
    const bytes = new TextEncoder().encode(redraw('👨‍👩‍👧', '👍🏽') + ' ko\u00adma 🇮🇩 ⚠️ selesai')
    const term = open()
    const recolor = new Recolor()
    for (const b of bytes) await write(term, recolor.push(new Uint8Array([b])))
    expect(row(term)).toBe('- 👍🏽 Stok hanya ada di ko\u00adma 🇮🇩 ⚠️ selesai')
  })
})
