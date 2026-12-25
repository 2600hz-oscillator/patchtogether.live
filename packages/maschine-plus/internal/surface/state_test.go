package surface

import (
	"testing"

	"patchtogether.live/maschine-plus/internal/protocol"
)

func TestApplyRoutesEachSlotToItsScreen(t *testing.T) {
	var s State
	if c := s.Apply(protocol.Message{Kind: protocol.KindHello}); !c.Has(0) || !c.Has(1) {
		t.Fatalf("hello must redraw both screens: %b", c)
	}
	if c := s.Apply(protocol.Message{Kind: protocol.KindSlotLegend, Slot: 3, Label: "Res", RGB: [3]uint8{1, 2, 3}}); !c.Has(0) || c.Has(1) {
		t.Fatalf("slot 3 is on the left screen: %b", c)
	}
	if c := s.Apply(protocol.Message{Kind: protocol.KindSlotValue, Slot: 4, Position: 99999, Text: "x"}); c.Has(0) || !c.Has(1) {
		t.Fatalf("slot 4 is on the right screen: %b", c)
	}
	snap := s.Snapshot()
	if !snap.Slots[3].Assigned || snap.Slots[3].HasValue || snap.Slots[4].Position != protocol.PositionMax || !snap.Slots[4].Assigned {
		t.Fatalf("%+v", snap.Slots)
	}
	s.Apply(protocol.Message{Kind: protocol.KindSlotClear, Slot: 3})
	s.Apply(protocol.Message{Kind: protocol.KindScreenMode, Screen: 1, Mode: 9, Title: "T"})
	snap = s.Snapshot()
	if snap.Slots[3] != (Slot{}) || snap.Screens[1] != (Screen{Mode: protocol.ModeLegends, Title: "T"}) {
		t.Fatalf("clear or unknown mode: %+v %+v", snap.Slots[3], snap.Screens[1])
	}
	for _, m := range []protocol.Message{
		{Kind: protocol.KindSlotLegend, Slot: 8},
		{Kind: protocol.KindSlotValue, Slot: -1},
		{Kind: protocol.KindScreenMode, Screen: 2},
	} {
		if c := s.Apply(m); c != 0 {
			t.Fatalf("out of range %+v redrew %b", m, c)
		}
	}
	if s.Ignored() != 3 {
		t.Fatalf("ignored %d", s.Ignored())
	}
	s.Apply(protocol.Message{Kind: protocol.KindHello})
	if snap := s.Snapshot(); snap.Slots[4].Assigned || snap.Hellos != 2 || snap.Screens[1].Title != "" {
		t.Fatalf("a second hello must start afresh: %+v", snap)
	}
}
