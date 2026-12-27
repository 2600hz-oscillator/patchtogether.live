// Package device is the seam between the daemon and the hardware. The real
// Maschine+ backends live in package hw (Linux only); package fake implements
// the same interfaces on any machine, so the whole protocol round trip runs on
// a laptop with no device.
package device

import (
	"context"

	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

// InputKind names what an Input is.
type InputKind int

// The kinds of panel input.
const (
	// InputKnob is a turn of one of the eight encoders: Index is the slot,
	// Detents the movement (positive is clockwise).
	InputKnob InputKind = iota
	// InputNav is a turn of the 4-D encoder: Detents clicks.
	InputNav
	// InputButton is a button pressed or released: Index is NI's button
	// number, Down whether it is held.
	InputButton
	// InputPad is a pad hit or released: Index is the pad id (0 is the top
	// left), Down whether it is held, Velocity 1..127 on a hit.
	InputPad
)

// Input is one thing that happened on the panel.
type Input struct {
	Kind     InputKind
	Index    int
	Detents  int
	Down     bool
	Velocity int
}

// Panel is the control surface: it reports what is turned, pressed and hit,
// and lights its LEDs.
type Panel interface {
	// Run reads the panel until ctx ends or the panel fails, calling input
	// for everything that happens. It returns nil when ctx ends.
	Run(ctx context.Context, input func(Input)) error
	// SetLEDs lights every LED: one byte each, `colour << 2 | state`.
	SetLEDs(leds [protocol.LEDCount]byte) error
	Close() error
}

// Display shows finished pictures on the two screens.
type Display interface {
	// Present shows c on screen 0 (left) or 1 (right).
	Present(screen int, c *render.Canvas) error
	Close() error
}

// MIDIPort is the control plane to the app: a raw MIDI byte stream.
type MIDIPort interface {
	// Run reads until ctx ends or the port fails, handing each chunk of
	// bytes to onBytes. It calls onOpen each time the port opens, the first
	// time included, before it reads from it. It returns nil when ctx ends.
	Run(ctx context.Context, onOpen func(), onBytes func([]byte)) error
	// Write sends bytes to the app. Safe for concurrent use.
	Write(b []byte) error
	Close() error
}
