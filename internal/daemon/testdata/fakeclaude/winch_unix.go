//go:build unix

package main

import (
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
)

// watchWinch appends "COLSxROWS" to <dir>/<id>.winch on every SIGWINCH and
// draws the screen again, as Claude Code redraws on a resize.
func watchWinch(dir, id string) {
	ch := make(chan os.Signal, 8)
	signal.Notify(ch, syscall.SIGWINCH)
	go func() {
		for range ch {
			if dir != "" && id != "" {
				if f, err := os.OpenFile(filepath.Join(dir, id+".winch"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
					f.WriteString(termSize() + "\n")
					f.Close()
				}
			}
			draw()
		}
	}()
}
