package protocol

import "encoding/binary"

// The video plane: one packet per frame per screen, little-endian.
//
//	0   4  magic 'PTMF'
//	4   1  screen (0 left, 1 right)
//	5   1  format (FormatJpeg)
//	6   2  width
//	8   2  height
//	10  1  seq, 0..127 per screen, wrapping (the FRAME ACK names it)
//	11  1  reserved, 0
//	12  4  payload byte length
//	16  …  payload
//
// The app sends one packet per WebSocket binary message, but FrameStream does
// not rely on that: it accepts packets split across or joined within writes,
// and resynchronises on the magic after garbage.

// FrameMagic is 'PTMF'.
var FrameMagic = [...]byte{0x50, 0x54, 0x4d, 0x46}

// FrameHeaderBytes is the fixed header size.
const FrameHeaderBytes = 16

// FormatJpeg is MaschineFrameFormat.Jpeg, the only format.
const FormatJpeg = 1

// FrameHeader is a parsed packet header.
type FrameHeader struct {
	Screen int
	Format int
	Width  int
	Height int
	Seq    int
	Length int
}

// ParseFrameHeader mirrors readMaschineFrameHeader.
func ParseFrameHeader(b []byte) (FrameHeader, bool) {
	if len(b) < FrameHeaderBytes || !hasMagic(b) {
		return FrameHeader{}, false
	}
	return FrameHeader{
		Screen: int(b[4]),
		Format: int(b[5]),
		Width:  int(binary.LittleEndian.Uint16(b[6:8])),
		Height: int(binary.LittleEndian.Uint16(b[8:10])),
		Seq:    int(b[10]),
		Length: int(binary.LittleEndian.Uint32(b[12:16])),
	}, true
}

// PackFrame mirrors packMaschineFrame. The daemon never sends frames; tests and
// the fake backend's tools use it.
func PackFrame(screen, format, width, height, seq int, payload []byte) []byte {
	out := make([]byte, FrameHeaderBytes+len(payload))
	copy(out, FrameMagic[:])
	out[4] = byte(screen)
	out[5] = byte(format)
	binary.LittleEndian.PutUint16(out[6:8], uint16(width))
	binary.LittleEndian.PutUint16(out[8:10], uint16(height))
	out[10] = byte(seq & 0x7f)
	binary.LittleEndian.PutUint32(out[12:16], uint32(len(payload)))
	copy(out[FrameHeaderBytes:], payload)
	return out
}

func hasMagic(b []byte) bool {
	return len(b) >= 4 && b[0] == FrameMagic[0] && b[1] == FrameMagic[1] && b[2] == FrameMagic[2] && b[3] == FrameMagic[3]
}

// FrameStream reassembles packets from an arbitrary byte stream.
type FrameStream struct {
	// MaxPayload bounds a packet's payload. A header that claims more is taken
	// as garbage: the stream skips past its magic and looks for the next one.
	MaxPayload int
	// OnFrame receives each complete packet. payload aliases an internal
	// buffer that is reused after OnFrame returns: copy it to keep it.
	OnFrame func(h FrameHeader, payload []byte)

	buf []byte
	// Skipped counts bytes discarded while looking for a magic.
	Skipped int
	// Rejected counts headers discarded for an impossible length.
	Rejected int
}

// Write feeds bytes. It never fails; bad input is skipped and counted.
func (s *FrameStream) Write(p []byte) (int, error) {
	s.buf = append(s.buf, p...)
	for {
		i := indexMagic(s.buf)
		if i < 0 {
			// Keep a tail that could be the start of a magic split across writes.
			keep := len(s.buf)
			if keep > len(FrameMagic)-1 {
				keep = len(FrameMagic) - 1
			}
			s.Skipped += len(s.buf) - keep
			s.buf = append(s.buf[:0], s.buf[len(s.buf)-keep:]...)
			break
		}
		if i > 0 {
			s.Skipped += i
			s.buf = append(s.buf[:0], s.buf[i:]...)
		}
		h, ok := ParseFrameHeader(s.buf)
		if !ok {
			break // need more header bytes
		}
		if h.Length > s.max() {
			s.Rejected++
			s.Skipped++
			s.buf = append(s.buf[:0], s.buf[1:]...)
			continue
		}
		total := FrameHeaderBytes + h.Length
		if len(s.buf) < total {
			break // need more payload bytes
		}
		if s.OnFrame != nil {
			s.OnFrame(h, s.buf[FrameHeaderBytes:total])
		}
		s.buf = append(s.buf[:0], s.buf[total:]...)
	}
	return len(p), nil
}

func (s *FrameStream) max() int {
	if s.MaxPayload > 0 {
		return s.MaxPayload
	}
	return DefaultMaxFramePayload
}

// DefaultMaxFramePayload is 2 MiB: a 480x272 JPEG is tens of kilobytes, so
// anything near this is not a frame.
const DefaultMaxFramePayload = 2 << 20

func indexMagic(b []byte) int {
	for i := 0; i+len(FrameMagic) <= len(b); i++ {
		if hasMagic(b[i:]) {
			return i
		}
	}
	return -1
}
