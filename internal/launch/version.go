package launch

import (
	"regexp"
	"slices"
	"strconv"
)

var versionRe = regexp.MustCompile(`^(\d+)\.(\d+)\.(\d+)`)

// interruptSince is the first Claude Code with the Interrupt hook event.
var interruptSince = []int{2, 1, 335}

// KnowsInterrupt reports whether this Claude Code has the Interrupt hook
// event. version is the output of `claude --version`, for example
// "2.1.358 (Claude Code)". An older one stops at a "Settings Warning" dialog
// on every start when the settings name an event it does not know, so a
// version that cannot be read counts as old.
func KnowsInterrupt(version string) bool {
	m := versionRe.FindStringSubmatch(version)
	if m == nil {
		return false
	}
	v := make([]int, 3)
	for i := range v {
		n, err := strconv.Atoi(m[i+1])
		if err != nil {
			return false
		}
		v[i] = n
	}
	return slices.Compare(v, interruptSince) >= 0
}
