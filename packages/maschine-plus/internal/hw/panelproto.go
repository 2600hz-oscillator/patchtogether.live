// Package hw is the real Maschine+ backend: the panel's USB HID interface
// through usbfs, the two framebuffers of NI's ni_mh1071_display driver, and the
// raw MIDI device of the USB MIDI gadget. The device files only exist on the
// Maschine+, so the Linux-only parts are in *_linux.go; the parsers here are
// plain functions, tested on any machine.
//
// Facts about the panel's wire format, as NI documents them (Maschine Plus Lab,
// "Interfacing", and the header of /usr/bin/ni-maschine-plus-demo on the
// developer image; no code of that script is used here):
//
//   - The panel is USB device 17cc:1820. Its HID interface has one interrupt IN
//     endpoint (input reports) and one interrupt OUT endpoint (output reports).
//     The kernel has no hidraw, so a program uses the usbfs device file.
//   - Input report 0x01 is the report id followed by 41 bytes. Of those, bytes
//     11 to 26 are the eight knobs, two bytes each, little endian. Each knob
//     counts 0 to 999 and wraps around.
//   - Input report 0x02 carries pad events; this daemon ignores it.
//   - Output report 0xF4 carries commands; the bytes 01 40 02 put the panel in
//     standalone mode, which Maschine does at start.
package hw

import (
	"encoding/binary"
	"errors"
)

// Panel USB ids.
const (
	PanelVendor  = 0x17cc
	PanelProduct = 0x1820
)

const (
	reportControls = 0x01
	knobsAt        = 1 + 11 // after the report id
	knobCount      = 8
	knobRange      = 1000 // each knob counts 0..999 and wraps
)

// StandaloneCommand is output report 0xF4 with the "standalone mode" command.
var StandaloneCommand = []byte{0xf4, 0x01, 0x40, 0x02}

// ParseKnobs reads the eight knob counters from input report 0x01, or
// reports false for any other report.
func ParseKnobs(report []byte) ([knobCount]int, bool) {
	var k [knobCount]int
	if len(report) < knobsAt+2*knobCount || report[0] != reportControls {
		return k, false
	}
	for i := range k {
		k[i] = int(binary.LittleEndian.Uint16(report[knobsAt+2*i:]))
	}
	return k, true
}

// KnobTracker turns absolute, wrapping knob counters into detents.
type KnobTracker struct {
	// CountsPerDetent is how many counter steps make one detent for the app
	// (one detent moves a param 1% of its range). Not documented by NI:
	// tune it on the device with --counts-per-detent.
	CountsPerDetent int

	have bool
	last [knobCount]int
	acc  [knobCount]int
}

// ErrKnobRange marks a counter outside 0..999.
var ErrKnobRange = errors.New("knob counter out of range")

// Update takes one report's counters and returns the detents each knob moved
// since the last one. The first report only sets the baseline.
func (t *KnobTracker) Update(k [knobCount]int) ([knobCount]int, error) {
	var out [knobCount]int
	for _, v := range k {
		if v < 0 || v >= knobRange {
			return out, ErrKnobRange
		}
	}
	if !t.have {
		t.last, t.have = k, true
		return out, nil
	}
	per := t.CountsPerDetent
	if per <= 0 {
		per = 1
	}
	for i, v := range k {
		// The shortest way round the wrap: a jump of more than half the range
		// is a turn the other way across 999 -> 0.
		d := ((v-t.last[i])%knobRange + knobRange + knobRange/2) % knobRange
		d -= knobRange / 2
		t.last[i] = v
		t.acc[i] += d
		out[i] = t.acc[i] / per // truncates toward zero; the rest carries over
		t.acc[i] -= out[i] * per
	}
	return out, nil
}
