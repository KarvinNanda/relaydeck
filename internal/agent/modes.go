package agent

import "strconv"

// maxModeCarry bounds the bytes kept between writes while a sequence is
// still open. A real mode sequence is a few bytes long.
const maxModeCarry = 64

// trackedModes are the independent DEC private modes a terminal that
// attaches late must be put in, in the order restore writes them. Mouse
// reporting and its encoding are tracked apart (see modes), and so is the
// alt screen (47, 1047, 1049). xterm.js 6 has no kitty keyboard or color
// scheme reports, so those are not tracked; Claude Code sends its keyboard
// modes again on every resize anyway.
var trackedModes = []int{
	1,    // application cursor keys
	25,   // cursor visible
	1004, // focus in and out reports
	2004, // bracketed paste
}

// modeDefaults are the modes that are on in a fresh terminal.
var modeDefaults = map[int]bool{25: true}

// modes follows the DEC private modes (CSI ? Pm h and CSI ? Pm l) and a full
// reset (ESC c) in an agent's output. The raw scrollback replay cannot be
// trusted for them: Claude Code enters the alt screen and turns on bracketed
// paste once, at start, and a 1 MiB tail loses those sequences. Not safe for
// concurrent use; Agent.publish calls feed under a.mu.
//
// Mouse reporting follows xterm.js 6 (InputHandler): one protocol is active,
// picked by the last DECSET of 9, 1000, 1002 or 1003, and a DECRST of any of
// them turns reporting off. One encoding is active: DECSET 1006 or 1016 picks
// it, a DECRST of either goes back to the default. 1005 and 1015 are not
// supported there, so they are ignored here.
type modes struct {
	on    map[int]bool
	proto int // active mouse protocol (9, 1000, 1002, 1003), 0 for none
	enc   int // active mouse encoding (1006, 1016), 0 for the default
	inAlt bool
	carry []byte // an ESC sequence still open at the end of the last write
}

func (m *modes) set(n int, v bool) {
	switch n {
	case 47, 1047, 1049:
		m.inAlt = v
	case 9, 1000, 1002, 1003:
		m.proto = 0
		if v {
			m.proto = n
		}
	case 1006, 1016:
		m.enc = 0
		if v {
			m.enc = n
		}
	case 1005, 1015:
	default:
		if m.on == nil {
			m.on = map[int]bool{}
		}
		m.on[n] = v
	}
}

func (m *modes) get(n int) bool {
	if v, ok := m.on[n]; ok {
		return v
	}
	return modeDefaults[n]
}

func (m *modes) reset() {
	m.on = nil
	m.proto, m.enc = 0, 0
	m.inAlt = false
}

func (m *modes) alt() bool { return m.inAlt }

// feed reads one chunk of output.
func (m *modes) feed(p []byte) {
	buf := p
	if len(m.carry) > 0 {
		buf = append(m.carry, p...)
		m.carry = nil
	}
	for i := 0; i < len(buf); i++ {
		if buf[i] != 0x1b {
			continue
		}
		n, done := m.sequence(buf[i:])
		if !done {
			if len(buf)-i <= maxModeCarry {
				m.carry = append([]byte(nil), buf[i:]...)
			}
			return
		}
		i += n - 1
	}
}

// sequence reads the sequence that starts with the ESC at s[0]. It returns
// how many bytes it used, and false when s ends before the sequence does.
func (m *modes) sequence(s []byte) (int, bool) {
	if len(s) < 2 {
		return 0, false
	}
	switch s[1] {
	case 'c':
		m.reset()
		return 2, true
	case '[':
	default:
		return 1, true
	}
	if len(s) < 3 {
		return 0, false
	}
	if s[2] != '?' {
		return 2, true // another CSI: its bytes are skipped as plain text
	}
	j := 3
	for j < len(s) && (s[j] >= '0' && s[j] <= '9' || s[j] == ';') {
		j++
	}
	if j == len(s) {
		return 0, false
	}
	if final := s[j]; final == 'h' || final == 'l' {
		for _, f := range splitParams(s[3:j]) {
			if n, err := strconv.Atoi(f); err == nil {
				m.set(n, final == 'h')
			}
		}
	}
	return j + 1, true
}

func splitParams(b []byte) []string {
	var out []string
	start := 0
	for i := 0; i <= len(b); i++ {
		if i == len(b) || b[i] == ';' {
			out = append(out, string(b[start:i]))
			start = i + 1
		}
	}
	return out
}

// restore returns the sequences that put a fresh terminal in the tracked
// modes, each one set or reset explicitly. It never switches screens.
func (m *modes) restore() []byte {
	var b []byte
	mode := func(n int, on bool) {
		b = append(b, "\x1b[?"...)
		b = strconv.AppendInt(b, int64(n), 10)
		if on {
			b = append(b, 'h')
		} else {
			b = append(b, 'l')
		}
	}
	for _, n := range trackedModes {
		mode(n, m.get(n))
	}
	mode(1000, false) // mouse reporting off, then the active protocol
	if m.proto != 0 {
		mode(m.proto, true)
	}
	mode(1006, false) // default encoding, then the active one
	if m.enc != 0 {
		mode(m.enc, true)
	}
	return b
}
