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
//   - Input report 0x01: bytes 0 to 9 are 80 button bits (bit n of byte n/8
//     is button n, NI's button number), byte 10's low four bits are the 4-D
//     encoder's position (it wraps at 16), bytes 11 to 26 are the eight knobs.
//     Bits 1, 32 and 63 are detection flags (pedal, mic, DC in), not buttons.
//   - Input report 0x02 carries pad events, three bytes each: the pad id (0 is
//     the top left pad), then the event kind in the top four bits and a 12-bit
//     value. The kinds are switch on, hit on, switch off, hit off, pressure. A
//     zero pad, zero kind and zero value ends the list.
//
// What the pads were MEASURED to do on the device (2026-12-23, the PT_MASCHINE_
// LOG_PADS log, the owner pressing one pad softly, at medium strength and
// hard): a soft or medium press sends SWITCH on and off and nothing else; a
// hard press sends HIT on and off and nothing else. Pressure streams between
// them, about every 25 ms. The value a press arrives with ran from 23 (soft)
// to 245 (hard), and earlier ordinary hits came in at about 260 to 480: far
// below the 12-bit range the pressure readings use. Listening to hit events
// alone, scaled to 4095, was why soft presses played nothing and hard ones
// played at velocity 8 to 15.
//   - Output reports 0x80 and 0x81 set the LEDs, one byte each
//     (`colour << 2 | state`): 0x80 carries LEDs 0 to 61, 0x81 LEDs 62 to 102.
//   - Output report 0xF4 carries commands; the bytes 01 40 02 put the panel in
//     standalone mode, which Maschine does at start.
package hw

import (
	"encoding/binary"
	"errors"
	"math"

	"patchtogether.live/maschine-plus/internal/protocol"
)

// Panel USB ids.
const (
	PanelVendor  = 0x17cc
	PanelProduct = 0x1820
)

const (
	reportControls = 0x01
	reportPads     = 0x02
	buttonsAt      = 1      // after the report id
	navAt          = 1 + 10 // the 4-D encoder's position, low four bits
	knobsAt        = 1 + 11
	knobCount      = 8
	knobRange      = 1000 // each knob counts 0..999 and wraps
	navRange       = 16   // the 4-D encoder's position wraps at 16

	// ButtonCount is the number of button bits in the controls report.
	ButtonCount = 80

	// Report ids of the two LED reports.
	ReportLEDs1 = 0x80
	ReportLEDs2 = 0x81
)

// flagBits are the controls report's detection flags: pedal, mic, DC in.
var flagBits = map[int]bool{1: true, 32: true, 63: true}

// IsButton reports whether bit n of the controls report is a button (not a
// detection flag, and in range).
func IsButton(n int) bool { return n >= 0 && n < ButtonCount && !flagBits[n] }

// Pad event kinds, the top four bits of a pad event's second byte.
const (
	PadSwitchOn = iota
	PadHitOn
	PadSwitchOff
	PadHitOff
	PadPressure
)

// PadMax is the largest 12-bit pad value.
const PadMax = 4095

// PadEvent is one event of a pads report.
type PadEvent struct {
	Pad, Kind, Value int
}

// ParsePadEvents reads the events of a pads report (report id 0x02), or
// reports false for any other report.
func ParsePadEvents(report []byte) ([]PadEvent, bool) {
	if len(report) < 1 || report[0] != reportPads {
		return nil, false
	}
	var out []PadEvent
	data := report[1:]
	for i := 0; i+2 < len(data); i += 3 {
		pad, hi, lo := int(data[i]), int(data[i+1]), int(data[i+2])
		if pad == 0 && hi == 0 && lo == 0 {
			break
		}
		if pad < protocol.Pads {
			out = append(out, PadEvent{Pad: pad, Kind: hi >> 4, Value: (hi&0x0f)<<8 | lo})
		}
	}
	return out, true
}

// PadVelocityFull is the press value that plays at full velocity: a hard hit
// (see the measurements above).
const PadVelocityFull = 400

// PadVelocity maps the value a press arrives with to MIDI velocity 1..127, on a
// square-root curve so soft presses keep some range: 23 plays at 30, 115 at
// 68, 245 at 99, and PadVelocityFull and above at 127.
func PadVelocity(value int) int {
	if value <= 0 {
		return 1
	}
	v := int(math.Round(127 * math.Sqrt(float64(value)/PadVelocityFull)))
	if v < 1 {
		v = 1
	}
	if v > 127 {
		v = 127
	}
	return v
}

// PadChange is one press, with its velocity, or one release.
type PadChange struct {
	Pad      int
	Down     bool
	Velocity int
}

// PadTracker turns pad events into presses and releases. A switch and a hit
// are both a press (the panel picks one by how hard the pad is struck), so
// either on event presses the pad and either off event lets it go. A press of
// a pad that is already down, and a release of one that is up, are dropped,
// so one press can never become two notes.
type PadTracker struct {
	down [protocol.Pads]bool
}

// Update takes one pad event and reports the press or release it makes, if
// any. Pressure readings make neither.
func (t *PadTracker) Update(e PadEvent) (PadChange, bool) {
	if e.Pad < 0 || e.Pad >= protocol.Pads {
		return PadChange{}, false
	}
	switch e.Kind {
	case PadSwitchOn, PadHitOn:
		if t.down[e.Pad] {
			return PadChange{}, false
		}
		t.down[e.Pad] = true
		return PadChange{Pad: e.Pad, Down: true, Velocity: PadVelocity(e.Value)}, true
	case PadSwitchOff, PadHitOff:
		if !t.down[e.Pad] {
			return PadChange{}, false
		}
		t.down[e.Pad] = false
		return PadChange{Pad: e.Pad}, true
	}
	return PadChange{}, false
}

// ParseButtons reads the 80 button bits of a controls report.
func ParseButtons(report []byte) ([ButtonCount]bool, bool) {
	var out [ButtonCount]bool
	if len(report) < buttonsAt+ButtonCount/8 || report[0] != reportControls {
		return out, false
	}
	for n := 0; n < ButtonCount; n++ {
		out[n] = report[buttonsAt+n/8]&(1<<(n%8)) != 0
	}
	return out, true
}

// ParseNav reads the 4-D encoder's position (0..15) from a controls report.
func ParseNav(report []byte) (int, bool) {
	if len(report) <= navAt || report[0] != reportControls {
		return 0, false
	}
	return int(report[navAt] & 0x0f), true
}

// ButtonTracker turns successive button states into presses and releases.
// The first report only sets the baseline, so a button held at start is not
// a press.
type ButtonTracker struct {
	have bool
	last [ButtonCount]bool
}

// ButtonChange is one button pressed or released.
type ButtonChange struct {
	Button int
	Down   bool
}

// Update returns the buttons (never the flags) that changed since the last
// report.
func (t *ButtonTracker) Update(b [ButtonCount]bool) []ButtonChange {
	if !t.have {
		t.last, t.have = b, true
		return nil
	}
	var out []ButtonChange
	for n := 0; n < ButtonCount; n++ {
		if b[n] != t.last[n] && IsButton(n) {
			out = append(out, ButtonChange{Button: n, Down: b[n]})
		}
	}
	t.last = b
	return out
}

// NavTracker turns the 4-D encoder's wrapping position into clicks. A jump of
// more than seven is a turn the other way across the wrap, as NI's demo reads
// it.
type NavTracker struct {
	have bool
	last int
}

// Update returns the clicks moved since the last report; the first report
// only sets the baseline.
func (t *NavTracker) Update(pos int) int {
	if !t.have {
		t.last, t.have = pos, true
		return 0
	}
	d := pos - t.last
	if d > 7 {
		d -= navRange
	} else if d < -7 {
		d += navRange
	}
	t.last = pos
	return d
}

// LEDReports splits the LED bytes into the two LED output reports, report id
// first.
func LEDReports(leds [protocol.LEDCount]byte) (first, second []byte) {
	first = append([]byte{ReportLEDs1}, leds[:protocol.LEDReportSplit]...)
	second = append([]byte{ReportLEDs2}, leds[protocol.LEDReportSplit:]...)
	return first, second
}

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
