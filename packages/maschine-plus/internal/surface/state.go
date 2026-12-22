// Package surface holds what the app has told the device to show: one legend
// per encoder and a mode per screen. The device keeps no knowledge of params;
// it draws exactly what it was sent.
package surface

import (
	"sync"

	"patchtogether.live/maschine-plus/internal/protocol"
)

// Slot is one encoder's legend.
type Slot struct {
	Assigned bool     `json:"assigned"`
	Label    string   `json:"label"`
	RGB      [3]uint8 `json:"rgb"`
	// HasValue is false until the first SlotValue for this slot.
	HasValue bool   `json:"hasValue"`
	Position int    `json:"position"` // 0..protocol.PositionMax
	Text     string `json:"text"`
}

// Screen is one display's mode.
type Screen struct {
	Mode  int    `json:"mode"`
	Title string `json:"title"`
}

// Snapshot is a copy of the whole state, safe to read without locks.
type Snapshot struct {
	Slots   [protocol.Encoders]Slot  `json:"slots"`
	Screens [protocol.Screens]Screen `json:"screens"`
	// Connected is true once the app has said HELLO.
	Connected bool `json:"connected"`
	Hellos    int  `json:"hellos"`
}

// ScreenOf returns the screen an encoder sits under.
func ScreenOf(slot int) int { return slot / protocol.EncodersPerScreen }

// State is the live surface, shared by the MIDI reader and the renderers.
type State struct {
	mu   sync.Mutex
	snap Snapshot
	// Ignored counts messages naming a slot or screen that does not exist.
	ignored int
}

// Changed is a bit set of screens whose picture changed.
type Changed uint8

// Has reports whether screen is in the set.
func (c Changed) Has(screen int) bool { return c&(1<<uint(screen)) != 0 }

const allScreens Changed = 1<<protocol.Screens - 1

// Apply folds one app message into the state and reports which screens need
// a redraw. HELLO starts a fresh session: the app repaints everything after it.
func (s *State) Apply(m protocol.Message) Changed {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch m.Kind {
	case protocol.KindHello:
		hellos := s.snap.Hellos + 1
		s.snap = Snapshot{Connected: true, Hellos: hellos}
		return allScreens
	case protocol.KindSlotLegend, protocol.KindSlotValue, protocol.KindSlotClear:
		if m.Slot < 0 || m.Slot >= protocol.Encoders {
			s.ignored++
			return 0
		}
		sl := &s.snap.Slots[m.Slot]
		switch m.Kind {
		case protocol.KindSlotLegend:
			sl.Assigned, sl.Label, sl.RGB = true, m.Label, m.RGB
		case protocol.KindSlotValue:
			pos := m.Position
			if pos > protocol.PositionMax {
				pos = protocol.PositionMax
			}
			sl.Assigned, sl.HasValue, sl.Position, sl.Text = true, true, pos, m.Text
		case protocol.KindSlotClear:
			*sl = Slot{}
		}
		return 1 << uint(ScreenOf(m.Slot))
	case protocol.KindScreenMode:
		if m.Screen < 0 || m.Screen >= protocol.Screens {
			s.ignored++
			return 0
		}
		mode := m.Mode
		if mode != protocol.ModeVideo {
			mode = protocol.ModeLegends
		}
		s.snap.Screens[m.Screen] = Screen{Mode: mode, Title: m.Title}
		return 1 << uint(m.Screen)
	}
	return 0
}

// Snapshot copies the state.
func (s *State) Snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snap
}

// Ignored is how many messages named a slot or screen out of range.
func (s *State) Ignored() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.ignored
}
