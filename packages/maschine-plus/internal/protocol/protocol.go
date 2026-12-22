// Package protocol is the daemon's side of the wire protocol between
// patchtogether.live and the Maschine+.
//
// The app's packages/web/src/lib/control/maschine/maschine-protocol.ts is the
// single source of truth. This file mirrors it; it does not extend it. The
// byte vectors in testdata/protocol-vectors.json are produced by the app's own
// encoders (scripts/maschine-plus-protocol-vectors.test.ts pins them in CI) and
// read back by this package's tests, so a change on either side fails a test
// until both agree.
//
// Two planes:
//
//	CONTROL, USB MIDI channel 1
//	  device -> app  relative CC per encoder (7-bit two's complement)
//	  app -> device  SysEx F0 7D 'P' 'T' 'M' <cmd> <payload...> F7
//	VIDEO, a byte stream of self-delimiting 'PTMF' packets (see frame.go)
package protocol

// Version is MASCHINE_PROTOCOL_VERSION. The app refuses a device that reports
// another one.
const Version = 1

// MIDIChannel is zero-based: channel 1.
const MIDIChannel = 0

// EncoderCCBase is the CC number of encoder 0; encoder n sends CC EncoderCCBase+n.
const EncoderCCBase = 14

// Encoders, Screens and EncodersPerScreen describe the hardware the app models:
// encoders 0-3 sit under the left screen (0), 4-7 under the right one (1).
const (
	Encoders          = 8
	Screens           = 2
	EncodersPerScreen = 4
)

// MASCHINE_VIDEO's numbers: each screen is ScreenWidth x ScreenHeight, and the
// case covers the rows from ScreenVisibleHeight down, which stay black.
const (
	ScreenWidth         = 480
	ScreenHeight        = 272
	ScreenVisibleHeight = 270
)

// VideoURL is MASCHINE_VIDEO_WS_URL, where the app opens the video socket.
const VideoURL = "ws://192.168.99.1:7177/ptm"

// Command bytes (MaschineCmd).
const (
	CmdHello      = 0x01 // app -> device, no payload
	CmdHelloReply = 0x02 // device -> app, <version>
	CmdSlotLegend = 0x10 // app -> device, <slot> <r hi> <r lo> <g hi> <g lo> <b hi> <b lo> <label...>
	CmdSlotValue  = 0x11 // app -> device, <slot> <pos msb> <pos lsb> <text...>
	CmdSlotClear  = 0x12 // app -> device, <slot>
	CmdScreenMode = 0x20 // app -> device, <screen> <mode> <title...>
	CmdVideoChunk = 0x30 // app -> device, <screen> <seq> <chunk msb lsb> <count msb lsb> <packed slice...>
	CmdFrameAck   = 0x31 // device -> app, <screen> <seq> <result>
)

// FRAME ACK results.
const (
	AckShown   = 0 // the frame is on the panel
	AckDropped = 1 // thrown away: bad JPEG, incomplete, superseded or not shown
)

// VideoChunkBytes is how many raw bytes of a PTMF packet one 0x30 chunk carries
// (the last chunk may carry fewer).
const VideoChunkBytes = 256

// Screen modes (MaschineScreenMode).
const (
	ModeLegends = 0
	ModeVideo   = 1
)

// Text limits the app truncates to before sending, and the position range.
const (
	LabelMax     = 16
	ValueTextMax = 12
	TitleMax     = 24
	PositionMax  = 0x3fff
)

// SysexHeader is F0 7D 'P' 'T' 'M'.
var SysexHeader = [...]byte{0xf0, 0x7d, 0x50, 0x54, 0x4d}

const (
	cmdAt     = len(SysexHeader)
	payloadAt = cmdAt + 1
)

// Kind names a decoded app -> device message.
type Kind int

// The message kinds DecodeSysex returns.
const (
	KindHello Kind = iota + 1
	KindSlotLegend
	KindSlotValue
	KindSlotClear
	KindScreenMode
	KindVideoChunk
)

func (k Kind) String() string {
	switch k {
	case KindHello:
		return "hello"
	case KindSlotLegend:
		return "slotLegend"
	case KindSlotValue:
		return "slotValue"
	case KindSlotClear:
		return "slotClear"
	case KindScreenMode:
		return "screenMode"
	case KindVideoChunk:
		return "videoChunk"
	}
	return "unknown"
}

// Message is one decoded app -> device SysEx. Only the fields of its Kind are
// set. Slot and Screen are as received: callers must bounds-check them, as the
// app's decoder does not.
type Message struct {
	Kind     Kind
	Slot     int
	RGB      [3]uint8
	Label    string
	Position int
	Text     string
	Screen   int
	Mode     int
	Title    string
	// A video chunk: slice Chunk of Count of the PTMF packet with this Seq,
	// already unpacked to raw bytes.
	Seq   int
	Chunk int
	Count int
	Data  []byte
}

// IsOurs reports whether b starts with our SysEx header and ends with F7.
func IsOurs(b []byte) bool {
	if len(b) < payloadAt+1 || b[len(b)-1] != 0xf7 {
		return false
	}
	for i, h := range SysexHeader {
		if b[i] != h {
			return false
		}
	}
	return true
}

// DecodeSysex mirrors decodeMaschineSysex: it decodes one complete SysEx
// message (F0 ... F7) the app sent, or reports false.
func DecodeSysex(b []byte) (Message, bool) {
	if !IsOurs(b) {
		return Message{}, false
	}
	end := len(b) - 1
	p := payloadAt
	switch b[cmdAt] {
	case CmdHello:
		return Message{Kind: KindHello}, true
	case CmdSlotLegend:
		if end < p+7 {
			return Message{}, false
		}
		return Message{
			Kind: KindSlotLegend,
			Slot: int(b[p]),
			RGB: [3]uint8{
				join8(b[p+1], b[p+2]),
				join8(b[p+3], b[p+4]),
				join8(b[p+5], b[p+6]),
			},
			Label: ascii(b[p+7 : end]),
		}, true
	case CmdSlotValue:
		if end < p+3 {
			return Message{}, false
		}
		return Message{
			Kind:     KindSlotValue,
			Slot:     int(b[p]),
			Position: int(b[p+1])<<7 | int(b[p+2]),
			Text:     ascii(b[p+3 : end]),
		}, true
	case CmdSlotClear:
		if end < p+1 {
			return Message{}, false
		}
		return Message{Kind: KindSlotClear, Slot: int(b[p])}, true
	case CmdScreenMode:
		if end < p+2 {
			return Message{}, false
		}
		return Message{
			Kind:   KindScreenMode,
			Screen: int(b[p]),
			Mode:   int(b[p+1]),
			Title:  ascii(b[p+2 : end]),
		}, true
	case CmdVideoChunk:
		if end < p+6 {
			return Message{}, false
		}
		return Message{
			Kind:   KindVideoChunk,
			Screen: int(b[p]),
			Seq:    int(b[p+1]),
			Chunk:  int(b[p+2])<<7 | int(b[p+3]),
			Count:  int(b[p+4])<<7 | int(b[p+5]),
			Data:   Unpack7(b[p+6 : end]),
		}, true
	}
	return Message{}, false
}

// Pack7 is the protocol's 8-bit-to-7-bit packing: each group of up to seven
// bytes becomes one byte of their top bits (bit i is the top bit of byte i),
// then the bytes with their top bits cleared. A short last group of k bytes
// becomes k+1 bytes.
func Pack7(raw []byte) []byte {
	out := make([]byte, 0, len(raw)+(len(raw)+6)/7)
	for i := 0; i < len(raw); i += 7 {
		g := raw[i:min(i+7, len(raw))]
		var top byte
		for j, c := range g {
			top |= (c >> 7) << j
		}
		out = append(out, top)
		for _, c := range g {
			out = append(out, c&0x7f)
		}
	}
	return out
}

// Unpack7 undoes Pack7, as the app's unpack7to8 does: a top-bits byte with
// nothing after it yields nothing, and stray bits are masked off. A damaged
// slice therefore unpacks to wrong bytes, never to an error; the packet's
// length and the JPEG decoder catch it.
func Unpack7(packed []byte) []byte {
	out := make([]byte, 0, len(packed))
	for g := 0; g < len(packed); g += 8 {
		top := packed[g] & 0x7f
		n := min(7, len(packed)-g-1)
		for i := 0; i < n; i++ {
			out = append(out, packed[g+1+i]&0x7f|(top>>i&1)<<7)
		}
	}
	return out
}

// FrameAck is F0 7D 'P' 'T' 'M' 31 <screen> <seq> <result> F7.
func FrameAck(screen, seq, result int) []byte {
	out := append([]byte{}, SysexHeader[:]...)
	return append(out, CmdFrameAck, byte(screen&0x7f), byte(seq&0x7f), byte(result&0x7f), 0xf7)
}

// join8 undoes the app's split8: a high bit, then the low seven. A malformed
// high byte saturates at 255 instead of wrapping.
func join8(hi, lo byte) uint8 {
	v := int(hi)<<7 | int(lo)
	if v > 255 {
		return 255
	}
	return uint8(v)
}

// ascii mirrors bytesToAscii: each byte masked to seven bits.
func ascii(b []byte) string {
	out := make([]byte, len(b))
	for i, c := range b {
		out[i] = c & 0x7f
	}
	return string(out)
}

// HelloReply is the device's answer to Hello: F0 7D 'P' 'T' 'M' 02 <version> F7.
func HelloReply() []byte {
	out := append([]byte{}, SysexHeader[:]...)
	return append(out, CmdHelloReply, Version&0x7f, 0xf7)
}

// MaxDetentsPerMessage matches the app's MAX_ENCODER_STEP: it clamps each
// relative CC to four detents, so a bigger turn must go out as several
// messages or the rest is lost.
const MaxDetentsPerMessage = 4

// EncodeRelative is the inverse of the app's decodeRelative: two's complement
// in seven bits, 1..63 clockwise and 65..127 counter-clockwise. Zero is a
// no-op and |delta| is clamped to 63.
func EncodeRelative(delta int) byte {
	if delta > 63 {
		delta = 63
	}
	if delta < -63 {
		delta = -63
	}
	if delta >= 0 {
		return byte(delta)
	}
	return byte(128 + delta)
}

// EncoderCCs turns a signed number of detents on one encoder into the CC
// messages to send, each worth at most MaxDetentsPerMessage detents.
func EncoderCCs(slot, detents int) [][]byte {
	if slot < 0 || slot >= Encoders || detents == 0 {
		return nil
	}
	var out [][]byte
	for detents != 0 {
		step := detents
		if step > MaxDetentsPerMessage {
			step = MaxDetentsPerMessage
		}
		if step < -MaxDetentsPerMessage {
			step = -MaxDetentsPerMessage
		}
		out = append(out, []byte{0xb0 | MIDIChannel, byte(EncoderCCBase + slot), EncodeRelative(step)})
		detents -= step
	}
	return out
}
