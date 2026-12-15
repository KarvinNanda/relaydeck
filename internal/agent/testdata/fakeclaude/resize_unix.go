//go:build unix

package main

import (
	"fmt"
	"os"
	"os/signal"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// slowResize makes the resize handler wait 400 ms before it reads the size,
// like Node when its event loop is busy with a big render.
var slowResize atomic.Bool

func watchResize() {
	ch := make(chan os.Signal, 4)
	signal.Notify(ch, syscall.SIGWINCH)
	go func() {
		for range ch {
			if slowResize.Load() {
				time.Sleep(400 * time.Millisecond)
			}
			ws, err := unix.IoctlGetWinsize(int(os.Stdout.Fd()), unix.TIOCGWINSZ)
			if err == nil {
				// Like Claude Code: a full clear and a redraw on every resize.
				fmt.Printf("\x1b[2JSIZE:%dx%d\n", ws.Col, ws.Row)
			}
		}
	}()
}

func setSlowResize() { slowResize.Store(true) }
