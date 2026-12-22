package protocol

import (
	"bytes"
	"testing"
)

func collectFrames(s *FrameStream) *[][]byte {
	var got [][]byte
	s.OnFrame = func(h FrameHeader, p []byte) {
		got = append(got, append([]byte{byte(h.Screen)}, p...))
	}
	return &got
}

func TestFrameStreamSplitJoinedAndGarbage(t *testing.T) {
	a := PackFrame(0, FormatJpeg, 480, 272, 0, []byte("left-frame"))
	c := PackFrame(1, FormatJpeg, 480, 272, 0, []byte("right"))
	stream := append(append(append([]byte("junk PTM"), a...), 0x00, 0x13), c...)

	for split := 1; split < len(stream); split++ {
		var s FrameStream
		got := collectFrames(&s)
		_, _ = s.Write(stream[:split])
		_, _ = s.Write(stream[split:])
		if len(*got) != 2 {
			t.Fatalf("split at %d: %d frames", split, len(*got))
		}
		if !bytes.Equal((*got)[0], append([]byte{0}, "left-frame"...)) || !bytes.Equal((*got)[1], append([]byte{1}, "right"...)) {
			t.Fatalf("split at %d: frames %q", split, *got)
		}
	}
}

func TestFrameStreamByteAtATime(t *testing.T) {
	var s FrameStream
	got := collectFrames(&s)
	for _, c := range append(PackFrame(1, FormatJpeg, 2, 2, 0, []byte{1, 2, 3}), PackFrame(0, FormatJpeg, 2, 2, 1, nil)...) {
		_, _ = s.Write([]byte{c})
	}
	if len(*got) != 2 {
		t.Fatalf("%d frames", len(*got))
	}
}

func TestFrameStreamRejectsAnImpossibleLengthAndResyncs(t *testing.T) {
	s := FrameStream{MaxPayload: 16}
	got := collectFrames(&s)
	bad := PackFrame(0, FormatJpeg, 480, 272, 0, make([]byte, 17))
	good := PackFrame(1, FormatJpeg, 480, 272, 0, []byte("ok"))
	_, _ = s.Write(append(bad[:FrameHeaderBytes], good...))
	if len(*got) != 1 || (*got)[0][0] != 1 {
		t.Fatalf("frames %q", *got)
	}
	if s.Rejected != 1 {
		t.Fatalf("rejected %d", s.Rejected)
	}
}

func TestFrameStreamHoldsOnlyATinyTailOfGarbage(t *testing.T) {
	var s FrameStream
	_ = collectFrames(&s)
	_, _ = s.Write(bytes.Repeat([]byte{0xaa}, 10000))
	if len(s.buf) >= len(FrameMagic) {
		t.Fatalf("kept %d bytes of garbage", len(s.buf))
	}
}

func TestMIDIStreamSysexWithRealtimeAndChannelNoise(t *testing.T) {
	var got [][]byte
	s := MIDIStream{OnSysex: func(m []byte) { got = append(got, append([]byte{}, m...)) }}
	hello := []byte{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x01, 0xf7}
	in := []byte{0x90, 0x40, 0x7f, 0xf0, 0x7d, 0xf8, 0x50, 0x54, 0x4d, 0x01, 0xf7, 0xb0, 0x01, 0x02}
	in = append(in, hello...)
	for split := 0; split <= len(in); split++ {
		got = nil
		_, _ = s.Write(in[:split])
		_, _ = s.Write(in[split:])
		if len(got) != 2 || !bytes.Equal(got[0], hello) || !bytes.Equal(got[1], hello) {
			t.Fatalf("split %d: % x", split, got)
		}
	}
}

func TestMIDIStreamDropsInterruptedAndOversizeSysex(t *testing.T) {
	var got [][]byte
	s := MIDIStream{MaxSysex: 8, OnSysex: func(m []byte) { got = append(got, append([]byte{}, m...)) }}
	_, _ = s.Write([]byte{0xf0, 0x01, 0x90, 0x40, 0x7f, 0xf7})             // a note-on interrupts it
	_, _ = s.Write([]byte{0xf0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xf7})          // too long
	_, _ = s.Write([]byte{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x12, 0x02, 0xf7}) // fits exactly
	if len(got) != 1 || got[0][5] != CmdSlotClear {
		t.Fatalf("got % x", got)
	}
	if s.Dropped != 2 {
		t.Fatalf("dropped %d", s.Dropped)
	}
}

func TestEncoderCCsSplitBigTurns(t *testing.T) {
	got := EncoderCCs(2, 10)
	want := [][]byte{{0xb0, 16, 4}, {0xb0, 16, 4}, {0xb0, 16, 2}}
	if len(got) != len(want) {
		t.Fatalf("% x", got)
	}
	for i := range want {
		if !bytes.Equal(got[i], want[i]) {
			t.Fatalf("% x", got)
		}
	}
	if n := EncoderCCs(1, -5); len(n) != 2 || n[0][2] != 124 || n[1][2] != 127 {
		t.Fatalf("% x", n)
	}
	if EncoderCCs(8, 1) != nil || EncoderCCs(-1, 1) != nil || EncoderCCs(0, 0) != nil {
		t.Fatal("out of range or zero must send nothing")
	}
}

func TestDecodeSysexRejectsMalformed(t *testing.T) {
	for _, m := range [][]byte{
		{0xf0, 0x7d, 0x50, 0x54, 0x5a, 0x01, 0xf7}, // PTZ, not ours
		{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x01},       // no F7
		{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x10, 0x00, 0xf7},
		{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x7f, 0xf7},
	} {
		if _, ok := DecodeSysex(m); ok {
			t.Errorf("decoded % x", m)
		}
	}
	m, ok := DecodeSysex([]byte{0xf0, 0x7d, 0x50, 0x54, 0x4d, 0x10, 0, 0x7f, 0x7f, 0, 0, 0, 0, 0xf7})
	if !ok || m.RGB[0] != 255 {
		t.Fatalf("a malformed high byte must saturate: %+v", m)
	}
}

func TestChunkAssemblerDropsWhatItCannotFinish(t *testing.T) {
	type ev struct {
		shown bool
		seq   int
		n     int
	}
	var evs []ev
	a := ChunkAssembler{
		OnPacket:  func(screen, seq int, p []byte) { evs = append(evs, ev{true, seq, len(p)}) },
		OnAbandon: func(screen, seq int) { evs = append(evs, ev{false, seq, 0}) },
	}
	feed := func(msgs [][]byte) {
		for _, m := range msgs {
			d, ok := DecodeSysex(m)
			if !ok {
				t.Fatalf("undecodable chunk % x", m)
			}
			a.Add(d)
		}
	}
	big := PackFrame(0, FormatJpeg, 480, 272, 1, make([]byte, 700)) // 3 chunks
	c1 := ChunkFrame(0, 1, big)
	c2 := ChunkFrame(0, 2, PackFrame(0, FormatJpeg, 480, 272, 2, make([]byte, 10)))
	feed(c1[:2]) // seq 1 left incomplete...
	feed(c2)     // ...when seq 2 starts: 1 is dropped, 2 completes
	feed(c1[2:]) // late chunks of the dropped seq 1 are ignored, so a frame
	feed(c1[:1]) // is never both dropped and shown
	want := []ev{{false, 1, 0}, {true, 2, 26}}
	if len(evs) != 2 || evs[0] != want[0] || evs[1] != want[1] {
		t.Fatalf("events %+v", evs)
	}
	// the next seq arrives out of order and still assembles
	c3 := ChunkFrame(0, 3, PackFrame(0, FormatJpeg, 480, 272, 3, make([]byte, 700)))
	feed([][]byte{c3[2], c3[0], c3[1]})
	if len(evs) != 3 || evs[2] != (ev{true, 3, FrameHeaderBytes + 700}) {
		t.Fatalf("events %+v", evs)
	}
	// a chunk claiming more data than a chunk holds is dropped at once
	evs = nil
	bad := ChunkFrame(1, 9, make([]byte, 300))[0]
	m, _ := DecodeSysex(bad)
	m.Data = append(m.Data, 1)
	a.Add(m)
	if len(evs) != 1 || evs[0] != (ev{false, 9, 0}) {
		t.Fatalf("oversize chunk: %+v", evs)
	}
}
