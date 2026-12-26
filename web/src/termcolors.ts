// Claude Code draws a submitted user prompt on a dark grey bar, secondary text
// in light grey and box rules in #888, all as truecolor SGR, so xterm's
// 16-color palette cannot change them. On relaydeck's dark navy terminal the
// prompt bar almost disappears and the transcript reads flat. Recolor
// rewrites those sequences in the output stream before xterm draws it:
//
//   prompt bar  48;2;N;N;N, N from 45 to 60 -> #1E3A5F, and its ❯ in blue
//   secondary   38;2;N;N;N, N 153 or 168    -> slate #94A3B8
//
// The bar was 55 until Claude Code 2.1.358 made it 50, so it is matched as a
// range: a small change of the grey must not turn the blue bar off again.
// The secondary text stays exact, because the animated "thinking" label
// fades through the greys next to it.
//
// Box rules (#888) stay as they are: the same color draws the folder label on
// the rule, and a darker rule made that label unreadable.
//
// Only these standalone sequences are touched. Anything else passes through,
// so if Claude Code changes its colors more than that, the panel simply shows
// Claude Code's own colors. The daemon reads the raw PTY bytes, so its screen
// detector is not affected.

const E = '\x1b['
export const PROMPT_BG = 0x1e3a5f
const PROMPT_OUT = `${E}48;2;30;58;95m`
const ARROW_OUT = `${E}38;2;96;165;250m❯`
const SECONDARY_OUT = `${E}38;2;148;163;184m`

// The bar: one grey (the same number three times). Its text color may come
// before the ❯ (2.1.358) or not (older versions).
const BAR = String.raw`\x1b\[48;2;(?<grey>4[5-9]|5\d|60);\k<grey>;\k<grey>m`
const TEXT_COLOR = String.raw`\x1b\[38;2;\d+;\d+;\d+m`
const PROMPT_IN = new RegExp(`${BAR}(?:(?<color>${TEXT_COLOR})?(?<arrow>❯))?`, 'g')
const SECONDARY_IN = new RegExp(String.raw`\x1b\[38;2;(153;153;153|168;168;168)m`, 'g')
// What a frame may end with when the rest is still to come: a cut sequence,
// or a bar whose ❯ has not arrived.
const UNFINISHED = new RegExp(String.raw`(?:${BAR}(?:${TEXT_COLOR})?)?(?:\x1b(?:\[[0-9;:?]*)?)?$`)

export class Recolor {
  private dec = new TextDecoder('utf-8')
  private carry = ''

  // push takes one output frame and returns the text to write to xterm. An
  // unfinished end is held back and finished with the next frame.
  push(frame: Uint8Array | string): string {
    const s = this.carry + (typeof frame === 'string' ? frame : this.dec.decode(frame, { stream: true }))
    const end = s.search(UNFINISHED)
    this.carry = s.slice(end)
    return s
      .slice(0, end)
      .replace(PROMPT_IN, (...m) => {
        const { color, arrow } = m.at(-1) as { color?: string; arrow?: string }
        return arrow ? `${PROMPT_OUT}${ARROW_OUT}${color ?? `${E}39m`}` : PROMPT_OUT
      })
      .replace(SECONDARY_IN, SECONDARY_OUT)
  }
}

interface CellLike {
  isBgRGB(): boolean
  getBgColor(): number
}
interface BufferLike {
  viewportY: number
  getLine(y: number): { getCell(x: number): CellLike | undefined } | undefined
}

// userRows lists the visible rows (0 = top of the viewport) that start with
// the recolored prompt background: the rows of submitted user prompts.
export function userRows(buf: BufferLike, rows: number): number[] {
  const out: number[] = []
  for (let r = 0; r < rows; r++) {
    const c = buf.getLine(buf.viewportY + r)?.getCell(0)
    if (c && c.isBgRGB() && c.getBgColor() === PROMPT_BG) out.push(r)
  }
  return out
}
