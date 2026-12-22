// Package device is the seam between the daemon and the hardware. The real
// Maschine+ backends live in package hw (Linux only); package fake implements
// the same interfaces on any machine, so the whole protocol round trip runs on
// a laptop with no device.
package device

import (
	"context"

	"patchtogether.live/maschine-plus/internal/render"
)

// Turn is a movement of one encoder, in detents (positive is clockwise).
type Turn struct {
	Slot    int
	Detents int
}

// Panel is the control surface: it reports encoder turns.
type Panel interface {
	// Run reads the panel until ctx ends or the panel fails, calling turn
	// for every movement. It returns nil when ctx ends.
	Run(ctx context.Context, turn func(Turn)) error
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
	// bytes to onBytes. It returns nil when ctx ends.
	Run(ctx context.Context, onBytes func([]byte)) error
	// Write sends bytes to the app. Safe for concurrent use.
	Write(b []byte) error
	Close() error
}
