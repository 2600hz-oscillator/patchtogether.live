package hw

import (
	"testing"

	"patchtogether.live/maschine-plus/internal/protocol"
)

// controls builds a controls report (id 0x01, 41 bytes after the id) with the
// given buttons held and the 4-D encoder at pos.
func controls(pos int, held ...int) []byte {
	r := make([]byte, 1+41)
	r[0] = reportControls
	for _, n := range held {
		r[1+n/8] |= 1 << (n % 8)
	}
	r[navAt] = byte(pos & 0x0f)
	return r
}

func TestParseButtonsReadsBitNOfByteNOver8(t *testing.T) {
	// 56 CHANNEL, 7 BUTTON_8, 0 PUSH_ENCODER, 79 TOUCH_KNOB_1: NI's numbers
	b, ok := ParseButtons(controls(0, 56, 7, 0, 79))
	if !ok {
		t.Fatal("a controls report did not parse")
	}
	for n := 0; n < ButtonCount; n++ {
		want := n == 56 || n == 7 || n == 0 || n == 79
		if b[n] != want {
			t.Errorf("button %d: %v, want %v", n, b[n], want)
		}
	}
	if _, ok := ParseButtons([]byte{reportPads, 0, 0, 0}); ok {
		t.Error("a pads report parsed as buttons")
	}
	if _, ok := ParseButtons([]byte{reportControls, 1, 2}); ok {
		t.Error("a short controls report parsed")
	}
}

func TestButtonTrackerSkipsTheBaselineAndTheFlags(t *testing.T) {
	var tr ButtonTracker
	first, _ := ParseButtons(controls(0, 45)) // PLAY held at start
	if got := tr.Update(first); got != nil {
		t.Fatalf("the first report made changes: %v", got)
	}
	// PLAY released, CHANNEL pressed, and the pedal, mic and DC-in flags set
	next, _ := ParseButtons(controls(0, 56, 1, 32, 63))
	got := tr.Update(next)
	want := []ButtonChange{{Button: 45, Down: false}, {Button: 56, Down: true}}
	if len(got) != len(want) {
		t.Fatalf("changes %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("change %d: %v, want %v", i, got[i], want[i])
		}
	}
	// positive control: the flags really were set in that report
	if !next[1] || !next[32] || !next[63] {
		t.Fatal("the flag bits were not in the report; the test proves nothing")
	}
}

func TestNavTrackerReadsTheWrapBothWays(t *testing.T) {
	var tr NavTracker
	steps := []struct{ pos, want int }{
		{3, 0}, // baseline
		{4, 1},
		{6, 2},
		{5, -1},
		{15, 0}, // filled below
	}
	steps[4].want = -6 // 5 -> 15 is ten forward, so six back across the wrap
	for i, s := range steps {
		if got := tr.Update(s.pos); got != s.want {
			t.Errorf("step %d to %d: %d, want %d", i, s.pos, got, s.want)
		}
	}
	if got := tr.Update(1); got != 2 { // 15 -> 1 forward across the wrap
		t.Errorf("15 to 1: %d, want 2", got)
	}
	pos, ok := ParseNav(controls(9))
	if !ok || pos != 9 {
		t.Errorf("ParseNav %d %v, want 9", pos, ok)
	}
}

func TestParsePadEventsStopsAtTheZeroEventAndDropsBadPads(t *testing.T) {
	r := []byte{reportPads,
		0, 0x1f, 0xff, // pad 0 hit on, value 4095
		15, 0x30, 0x00, // pad 15 hit off
		20, 0x10, 0x10, // no pad 20: dropped
		3, 0x40, 0x22, // pad 3 pressure 0x022
		0, 0, 0, // the end
		5, 0x10, 0x01, // after the end: never read
	}
	got, ok := ParsePadEvents(r)
	if !ok {
		t.Fatal("a pads report did not parse")
	}
	want := []PadEvent{{0, PadHitOn, 4095}, {15, PadHitOff, 0}, {3, PadPressure, 0x22}}
	if len(got) != len(want) {
		t.Fatalf("events %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("event %d: %v, want %v", i, got[i], want[i])
		}
	}
	if _, ok := ParsePadEvents(controls(0)); ok {
		t.Error("a controls report parsed as pads")
	}
}

func TestPadVelocityCoversOneTo127(t *testing.T) {
	// 23 and 245 are the softest and hardest presses measured on the device.
	for _, c := range []struct{ value, want int }{{0, 1}, {1, 6}, {23, 30}, {115, 68}, {245, 99}, {PadVelocityFull, 127}, {PadMax, 127}, {9999, 127}} {
		if got := PadVelocity(c.value); got != c.want {
			t.Errorf("PadVelocity(%d) = %d, want %d", c.value, got, c.want)
		}
	}
}

func TestLEDReportsSplitAt62(t *testing.T) {
	var leds [protocol.LEDCount]byte
	for i := range leds {
		leds[i] = byte(i)
	}
	a, b := LEDReports(leds)
	if a[0] != ReportLEDs1 || len(a) != 1+62 || a[1] != 0 || a[62] != 61 {
		t.Errorf("first report: id %#x, %d bytes, % x…", a[0], len(a), a[:4])
	}
	if b[0] != ReportLEDs2 || len(b) != 1+41 || b[1] != 62 || b[41] != 102 {
		t.Errorf("second report: id %#x, %d bytes, % x…", b[0], len(b), b[:4])
	}
	if protocol.LEDPad+15 != protocol.LEDCount-1 {
		t.Errorf("the last pad's LED is %d, the last LED %d", protocol.LEDPad+15, protocol.LEDCount-1)
	}
}

// The press shapes measured on the device (2026-12-23): soft and medium presses
// send switch events only, hard ones hit events only, pressure in between.
func TestPadTrackerTakesSwitchesAndHitsAsPresses(t *testing.T) {
	var tr PadTracker
	events := []PadEvent{
		{12, PadPressure, 21},
		{12, PadSwitchOn, 23}, {12, PadPressure, 136}, {12, PadPressure, 3106}, {12, PadSwitchOff, 0}, {12, PadPressure, 0},
		{12, PadHitOn, 245}, {12, PadPressure, 4094}, {12, PadHitOff, 0},
	}
	var got []PadChange
	for _, e := range events {
		if c, ok := tr.Update(e); ok {
			got = append(got, c)
		}
	}
	want := []PadChange{{12, true, PadVelocity(23)}, {12, false, 0}, {12, true, PadVelocity(245)}, {12, false, 0}}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("change %d = %+v, want %+v", i, got[i], want[i])
		}
	}
}

func TestPadTrackerNeverPressesAPadTwice(t *testing.T) {
	var tr PadTracker
	steps := []struct {
		e    PadEvent
		want bool
	}{
		{PadEvent{3, PadSwitchOn, 50}, true},
		{PadEvent{3, PadHitOn, 300}, false}, // already down
		{PadEvent{3, PadSwitchOn, 60}, false},
		{PadEvent{4, PadHitOff, 0}, false}, // never pressed
		{PadEvent{3, PadHitOff, 0}, true},
		{PadEvent{3, PadSwitchOff, 0}, false}, // already up
		{PadEvent{99, PadHitOn, 300}, false},  // not a pad
	}
	for i, s := range steps {
		if _, ok := tr.Update(s.e); ok != s.want {
			t.Errorf("step %d (%+v): changed = %v, want %v", i, s.e, ok, s.want)
		}
	}
}
