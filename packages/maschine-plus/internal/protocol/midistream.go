package protocol

// MIDIStream splits a raw MIDI byte stream (a rawmidi device, a TCP socket in
// the fake backend) into SysEx messages. The app sends the device nothing but
// SysEx, so channel messages are skipped. Real-time bytes (F8-FF) may appear
// anywhere, even inside a SysEx, and are dropped without ending it. Any other
// status byte inside a SysEx ends it as malformed.
type MIDIStream struct {
	// MaxSysex bounds one SysEx. A longer one is dropped whole.
	MaxSysex int
	// OnSysex receives each complete SysEx, F0 and F7 included. The slice is
	// reused after OnSysex returns.
	OnSysex func(msg []byte)

	buf      []byte
	inSysex  bool
	overflow bool
	// Dropped counts SysEx messages discarded as malformed or too long.
	Dropped int
}

// DefaultMaxSysex leaves room for the planned SysEx video fallback.
const DefaultMaxSysex = 1 << 20

// Write feeds bytes. It never fails.
func (s *MIDIStream) Write(p []byte) (int, error) {
	for _, c := range p {
		switch {
		case c >= 0xf8:
			// real-time: ignore, never interrupts a SysEx
		case c == 0xf0:
			if s.inSysex {
				s.Dropped++
			}
			s.inSysex, s.overflow = true, false
			s.buf = append(s.buf[:0], c)
		case c == 0xf7:
			if s.inSysex {
				if s.overflow {
					s.Dropped++
				} else if s.OnSysex != nil {
					s.OnSysex(append(s.buf, c))
				}
			}
			s.inSysex = false
		case c&0x80 != 0:
			if s.inSysex {
				s.Dropped++
				s.inSysex = false
			}
		default:
			if s.inSysex && !s.overflow {
				if len(s.buf) >= s.max() {
					s.overflow = true
				} else {
					s.buf = append(s.buf, c)
				}
			}
		}
	}
	return len(p), nil
}

func (s *MIDIStream) max() int {
	if s.MaxSysex > 0 {
		return s.MaxSysex
	}
	return DefaultMaxSysex
}
