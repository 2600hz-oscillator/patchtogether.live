//go:build !linux

package hw

import (
	"context"
	"errors"
	"log"

	"patchtogether.live/maschine-plus/internal/device"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

var errNotHere = errors.New("the device backend runs only on the Maschine+ (Linux); use --backend fake here")

// Panel is unavailable off the device.
type Panel struct{}

// OpenPanel fails off the device.
func OpenPanel(int, *log.Logger) (*Panel, error) { return nil, errNotHere }

// Run implements device.Panel.
func (*Panel) Run(context.Context, func(device.Input)) error { return errNotHere }

// SetLEDs implements device.Panel.
func (*Panel) SetLEDs([protocol.LEDCount]byte) error { return errNotHere }

// Close implements device.Panel.
func (*Panel) Close() error { return nil }

// Display is unavailable off the device.
type Display struct{}

// OpenDisplay fails off the device.
func OpenDisplay() (*Display, error) { return nil, errNotHere }

// Present implements device.Display.
func (*Display) Present(int, *render.Canvas) error { return errNotHere }

// Close implements device.Display.
func (*Display) Close() error { return nil }

// DetachConsole fails off the device.
func DetachConsole() error { return errNotHere }

// MIDI is unavailable off the device.
type MIDI struct {
	Log *log.Logger
}

// OpenMIDI fails off the device.
func OpenMIDI(string) (*MIDI, error) { return nil, errNotHere }

// Name is empty off the device.
func (*MIDI) Name() string { return "" }

// Run implements device.MIDIPort.
func (*MIDI) Run(context.Context, func(), func([]byte)) error { return errNotHere }

// Write implements device.MIDIPort.
func (*MIDI) Write([]byte) error { return errNotHere }

// Close implements device.MIDIPort.
func (*MIDI) Close() error { return nil }
