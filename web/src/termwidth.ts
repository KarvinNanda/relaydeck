// How many columns a character takes in the terminal panels.
//
// Claude Code counts the columns of its own output, then moves the cursor by
// that count and sends only the cells that changed. When xterm.js counts a
// character differently, every partial redraw of that row (a scroll, for
// example) lands beside its place and leaves old letters behind. xterm's
// default table is Unicode 6, where most emoji take 1 column, not 2.
//
// Two sources together give Claude Code's count:
//   - UnicodeGraphemesAddon decides which characters join into one symbol
//     (a family emoji, a flag, a letter with an accent). Its own widths stop
//     at Unicode 15 and miss about 90 emoji, so they are used only for
//     joined characters.
//   - get-east-asian-width gives the width of everything else.
//
// termwidth.test.ts compares the result with string-width for every character.

import type { IUnicodeVersionProvider, Terminal } from '@xterm/xterm'
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes'
import { eastAsianWidth } from 'get-east-asian-width'

const VERSION = 'claude-code'
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Mn}\p{Me}]/u
const FLAG_LETTER = /\p{Regional_Indicator}/u
// Joined to the letter before it, but drawn beside it: vowel signs of Indic
// scripts and the halfwidth Japanese voice marks.
const SPACING_MARK = /[\p{Mc}\uff9e\uff9f]/u

// xterm packs a character's properties in one number: bit 0 is "joins the
// character before it", bits 1 and 2 are the width, the rest is addon state.
const JOIN = 1
const widthOf = (props: number) => (props >> 1) & 3
const withWidth = (props: number, width: number) => (props & ~6) | (width << 1)

function graphemeProvider(): IUnicodeVersionProvider {
  let provider: IUnicodeVersionProvider | undefined
  // The addon does not export its provider, it only registers it. The last
  // one it registers is the one with graphemes.
  const unicode = { activeVersion: '', versions: [], register: (p: IUnicodeVersionProvider) => (provider = p) }
  new UnicodeGraphemesAddon().activate({ unicode } as unknown as Terminal)
  return provider!
}

// useClaudeWidths makes term count columns like Claude Code. Call it before
// the first write. term needs the allowProposedApi option.
export function useClaudeWidths(term: Terminal): void {
  const base = graphemeProvider()
  term.unicode.register({
    version: VERSION,
    wcwidth: (code) => base.wcwidth(code),
    charProperties(code, preceding) {
      const props = base.charProperties(code, preceding)
      if (code < 0xa0) return props
      const char = String.fromCodePoint(code)
      if (props & JOIN) {
        if (SPACING_MARK.test(char)) return withWidth(props, Math.min(widthOf(preceding) + eastAsianWidth(code), 3))
        // U+FE0F asks for the emoji style, which is 2 columns (⚠ and ⚠️).
        if (code !== 0xfe0f && INVISIBLE.test(char)) return withWidth(props, widthOf(preceding))
        return props
      }
      // preceding is 0 at the start of a text run: nothing to join.
      if (preceding !== 0 && INVISIBLE.test(char)) return preceding | JOIN
      return withWidth(props, FLAG_LETTER.test(char) ? 2 : eastAsianWidth(code))
    },
  })
  term.unicode.activeVersion = VERSION
}
