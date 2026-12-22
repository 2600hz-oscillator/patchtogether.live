// Package fake implements the device seam on any machine: a panel you turn
// from code or HTTP, displays that keep their pictures in memory, and a MIDI
// port that is either an in-memory pipe (tests) or a TCP socket carrying raw
// MIDI bytes (the round-trip harness). Nothing here touches hardware.
package fake

import (
	"context"
	"errors"
	"net"
	"sync"

	"patchtogether.live/maschine-plus/internal/device"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

// ── panel ───────────────────────────────────────────────────────────────────

// Panel turns encoders on request.
type Panel struct {
	turns chan device.Turn
}

// NewPanel returns a panel with nothing turned.
func NewPanel() *Panel { return &Panel{turns: make(chan device.Turn, 256)} }

// Turn moves one encoder. It reports false if the slot does not exist.
func (p *Panel) Turn(slot, detents int) bool {
	if slot < 0 || slot >= protocol.Encoders {
		return false
	}
	p.turns <- device.Turn{Slot: slot, Detents: detents}
	return true
}

// Run implements device.Panel.
func (p *Panel) Run(ctx context.Context, turn func(device.Turn)) error {
	for {
		select {
		case <-ctx.Done():
			return nil
		case t := <-p.turns:
			turn(t)
		}
	}
}

// Close implements device.Panel.
func (p *Panel) Close() error { return nil }

// ── display ─────────────────────────────────────────────────────────────────

// Display keeps the last picture of each screen.
type Display struct {
	mu       sync.Mutex
	screens  [protocol.Screens]*render.Canvas
	presents [protocol.Screens]int
	notify   chan int
}

// NewDisplay returns two black screens.
func NewDisplay() *Display {
	d := &Display{notify: make(chan int, 64)}
	for i := range d.screens {
		d.screens[i] = render.NewCanvas()
	}
	return d
}

// Present implements device.Display.
func (d *Display) Present(screen int, c *render.Canvas) error {
	if screen < 0 || screen >= protocol.Screens {
		return errors.New("no such screen")
	}
	d.mu.Lock()
	d.screens[screen].CopyFrom(c)
	d.presents[screen]++
	d.mu.Unlock()
	select {
	case d.notify <- screen:
	default:
	}
	return nil
}

// Snapshot copies one screen's current picture.
func (d *Display) Snapshot(screen int) *render.Canvas {
	c := render.NewCanvas()
	d.mu.Lock()
	c.CopyFrom(d.screens[screen])
	d.mu.Unlock()
	return c
}

// Presents is how many pictures a screen has shown.
func (d *Display) Presents(screen int) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.presents[screen]
}

// Presented delivers the screen number after each Present (lossy).
func (d *Display) Presented() <-chan int { return d.notify }

// Close implements device.Display.
func (d *Display) Close() error { return nil }

// ── MIDI over an in-memory pipe ─────────────────────────────────────────────

// Pipe is a MIDI port whose other end is the test: To feeds the daemon,
// From collects what the daemon sent.
type Pipe struct {
	in  chan []byte
	out chan []byte
}

// NewPipe returns a connected pipe.
func NewPipe() *Pipe { return &Pipe{in: make(chan []byte, 256), out: make(chan []byte, 256)} }

// Send gives the daemon bytes, as if the app had sent them.
func (p *Pipe) Send(b []byte) { p.in <- append([]byte{}, b...) }

// Sent delivers each Write the daemon made, in order.
func (p *Pipe) Sent() <-chan []byte { return p.out }

// Run implements device.MIDIPort.
func (p *Pipe) Run(ctx context.Context, onBytes func([]byte)) error {
	for {
		select {
		case <-ctx.Done():
			return nil
		case b := <-p.in:
			onBytes(b)
		}
	}
}

// Write implements device.MIDIPort.
func (p *Pipe) Write(b []byte) error {
	p.out <- append([]byte{}, b...)
	return nil
}

// Close implements device.MIDIPort.
func (p *Pipe) Close() error { return nil }

// ── MIDI over TCP ───────────────────────────────────────────────────────────

// TCPMIDI listens on a TCP address and treats one client at a time as the
// app's MIDI port: raw MIDI bytes both ways. A new client replaces the old one.
// It stands in for the USB MIDI gadget on a computer without one.
type TCPMIDI struct {
	ln   net.Listener
	mu   sync.Mutex
	conn net.Conn
}

// ListenTCPMIDI binds addr (use 127.0.0.1:0 for a free port).
func ListenTCPMIDI(addr string) (*TCPMIDI, error) {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	return &TCPMIDI{ln: ln}, nil
}

// Addr is the bound address.
func (t *TCPMIDI) Addr() string { return t.ln.Addr().String() }

// Run implements device.MIDIPort.
func (t *TCPMIDI) Run(ctx context.Context, onBytes func([]byte)) error {
	var readMu sync.Mutex // one MIDI stream: a replaced client's last bytes never interleave
	deliver := func(b []byte) {
		readMu.Lock()
		defer readMu.Unlock()
		onBytes(b)
	}
	go func() {
		<-ctx.Done()
		_ = t.ln.Close()
		t.mu.Lock()
		if t.conn != nil {
			_ = t.conn.Close()
		}
		t.mu.Unlock()
	}()
	for {
		c, err := t.ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			return err
		}
		t.mu.Lock()
		if t.conn != nil {
			_ = t.conn.Close()
		}
		t.conn = c
		t.mu.Unlock()
		go func(c net.Conn) {
			buf := make([]byte, 4096)
			for {
				n, err := c.Read(buf)
				if n > 0 {
					deliver(buf[:n])
				}
				if err != nil {
					return
				}
			}
		}(c)
	}
}

// Write implements device.MIDIPort. With no client connected the bytes are
// dropped, as a MIDI cable with nothing on the other end would.
func (t *TCPMIDI) Write(b []byte) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.conn == nil {
		return nil
	}
	_, err := t.conn.Write(b)
	return err
}

// Close implements device.MIDIPort.
func (t *TCPMIDI) Close() error { return t.ln.Close() }
