package hw

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// newPTY opens a pseudo-terminal and points link at its far end. Closing the
// returned end makes a read at the far end fail, as the USB MIDI device does
// when it goes away.
func newPTY(t *testing.T, link string) *os.File {
	t.Helper()
	m, err := os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		t.Fatal(err)
	}
	var unlock int32
	var n uint32
	for _, c := range []struct {
		req uintptr
		arg unsafe.Pointer
	}{{syscall.TIOCSPTLCK, unsafe.Pointer(&unlock)}, {syscall.TIOCGPTN, unsafe.Pointer(&n)}} {
		if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, m.Fd(), c.req, uintptr(c.arg)); e != 0 {
			t.Fatal(e)
		}
	}
	_ = os.Remove(link)
	if err := os.Symlink(fmt.Sprintf("/dev/pts/%d", n), link); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestRunSaysEachTimeTheMIDIDeviceOpens(t *testing.T) {
	link := filepath.Join(t.TempDir(), "midi")
	first := newPTY(t, link)
	m, err := OpenMIDI(link)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	opened := make(chan struct{}, 8)
	done := make(chan error, 1)
	go func() { done <- m.Run(ctx, func() { opened <- struct{}{} }, func([]byte) {}) }()
	wait := func(what string) {
		t.Helper()
		select {
		case <-opened:
		case <-time.After(10 * time.Second):
			t.Fatalf("nothing was said when the device %s", what)
		}
	}
	wait("opened")

	second := newPTY(t, link) // the device node is made again
	defer second.Close()
	first.Close() // and the old one is gone
	wait("came back")

	// What is written now goes to the new device.
	if err := m.Write([]byte{0x90, 1, 2}); err != nil {
		t.Fatal(err)
	}
	got := make([]byte, 3)
	if _, err := second.Read(got); err != nil || got[0] != 0x90 {
		t.Fatalf("read % x, %v", got, err)
	}

	cancel()
	second.Close() // ends the read, whatever kind of file it is on
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Run did not end with its context")
	}
}
