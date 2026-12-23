package protocol

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// The vectors come from the app's own encoders and decoders; see
// scripts/maschine-plus-protocol-vectors.test.ts, which pins this file in CI.
type vectors struct {
	Constants struct {
		Version          int            `json:"version"`
		MIDIChannel      int            `json:"midiChannel"`
		EncoderCCBase    int            `json:"encoderCcBase"`
		RawSysexHeader   []int          `json:"sysexHeader"`
		Cmd              map[string]int `json:"cmd"`
		ScreenMode       map[string]int `json:"screenMode"`
		NavCC            int            `json:"navCc"`
		ButtonChannel    int            `json:"buttonChannel"`
		PadChannel       int            `json:"padChannel"`
		LEDCount         int            `json:"ledCount"`
		LEDReportSplit   int            `json:"ledReportSplit"`
		LEDPad           int            `json:"ledPad"`
		OverlayMax       int            `json:"overlayMax"`
		LabelMax         int            `json:"labelMax"`
		ValueTextMax     int            `json:"valueTextMax"`
		TitleMax         int            `json:"titleMax"`
		PositionMax      int            `json:"positionMax"`
		FrameMagic       []int          `json:"frameMagic"`
		FrameHeaderBytes int            `json:"frameHeaderBytes"`
		FrameFormat      map[string]int `json:"frameFormat"`
		FrameResult      map[string]int `json:"frameResult"`
		SeqMod           int            `json:"seqMod"`
		SysexChunkBytes  int            `json:"sysexChunkBytes"`
		VideoWsURL       string         `json:"videoWsUrl"`
		Video            struct {
			Width         int `json:"width"`
			Height        int `json:"height"`
			VisibleHeight int `json:"visibleHeight"`
		} `json:"video"`
	} `json:"constants"`
	AppToDevice []struct {
		Name    string `json:"name"`
		Bytes   []int  `json:"bytes"`
		Decoded struct {
			Cmd      string `json:"cmd"`
			Slot     int    `json:"slot"`
			RGB      []int  `json:"rgb"`
			Label    string `json:"label"`
			Position int    `json:"position"`
			Text     string `json:"text"`
			Screen   int    `json:"screen"`
			Mode     int    `json:"mode"`
			Title    string `json:"title"`
			First    int    `json:"first"`
			LedBytes []int  `json:"bytes"`
		} `json:"decoded"`
	} `json:"appToDevice"`
	Packing []struct {
		Raw    []int `json:"raw"`
		Packed []int `json:"packed"`
	} `json:"packing"`
	Chunked []struct {
		Name   string `json:"name"`
		Screen int    `json:"screen"`
		Seq    int    `json:"seq"`
		Packet []int  `json:"packet"`
		Chunks []struct {
			Bytes   []int `json:"bytes"`
			Decoded struct {
				Cmd    string `json:"cmd"`
				Screen int    `json:"screen"`
				Seq    int    `json:"seq"`
				Index  int    `json:"index"`
				Count  int    `json:"count"`
				Bytes  []int  `json:"bytes"`
			} `json:"decoded"`
		} `json:"chunks"`
	} `json:"chunked"`
	DeviceToApp []struct {
		Name    string `json:"name"`
		Bytes   []int  `json:"bytes"`
		Decoded struct {
			Kind    string `json:"kind"`
			Slot    int    `json:"slot"`
			Delta   int    `json:"delta"`
			Version int    `json:"version"`
			Screen   int    `json:"screen"`
			Seq      int    `json:"seq"`
			Result   int    `json:"result"`
			ID       int    `json:"id"`
			Down     bool   `json:"down"`
			Pad      int    `json:"pad"`
			Velocity int    `json:"velocity"`
		} `json:"decoded"`
	} `json:"deviceToApp"`
	Frames []struct {
		Name    string `json:"name"`
		Screen  int    `json:"screen"`
		Width   int    `json:"width"`
		Height  int    `json:"height"`
		Seq     int    `json:"seq"`
		Format  int    `json:"format"`
		Payload []int  `json:"payload"`
		Bytes   []int  `json:"bytes"`
		Header  struct {
			Seq int `json:"seq"`
		} `json:"header"`
	} `json:"frames"`
}

func loadVectors(t *testing.T) vectors {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "testdata", "protocol-vectors.json"))
	if err != nil {
		t.Fatalf("read vectors: %v", err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("parse vectors: %v", err)
	}
	if len(v.AppToDevice) == 0 || len(v.DeviceToApp) == 0 || len(v.Frames) == 0 || len(v.Packing) == 0 || len(v.Chunked) == 0 {
		t.Fatalf("vectors file has an empty section: %d/%d/%d/%d/%d",
			len(v.AppToDevice), len(v.DeviceToApp), len(v.Frames), len(v.Packing), len(v.Chunked))
	}
	return v
}

func b(ints []int) []byte {
	out := make([]byte, len(ints))
	for i, n := range ints {
		out[i] = byte(n)
	}
	return out
}

func TestConstantsMatchTheApp(t *testing.T) {
	c := loadVectors(t).Constants
	check := func(name string, got, want int) {
		t.Helper()
		if got != want {
			t.Errorf("%s: daemon has %d, app has %d", name, got, want)
		}
	}
	check("version", Version, c.Version)
	check("midi channel", MIDIChannel, c.MIDIChannel)
	check("encoder CC base", EncoderCCBase, c.EncoderCCBase)
	check("nav CC", NavCC, c.NavCC)
	check("button channel", ButtonChannel, c.ButtonChannel)
	check("pad channel", PadChannel, c.PadChannel)
	check("led count", LEDCount, c.LEDCount)
	check("led report split", LEDReportSplit, c.LEDReportSplit)
	check("led pad", LEDPad, c.LEDPad)
	check("cmd Leds", CmdLeds, c.Cmd["Leds"])
	check("label max", LabelMax, c.LabelMax)
	check("value text max", ValueTextMax, c.ValueTextMax)
	check("title max", TitleMax, c.TitleMax)
	check("position max", PositionMax, c.PositionMax)
	check("frame header bytes", FrameHeaderBytes, c.FrameHeaderBytes)
	check("cmd Hello", CmdHello, c.Cmd["Hello"])
	check("cmd HelloReply", CmdHelloReply, c.Cmd["HelloReply"])
	check("cmd SlotLegend", CmdSlotLegend, c.Cmd["SlotLegend"])
	check("cmd SlotValue", CmdSlotValue, c.Cmd["SlotValue"])
	check("cmd SlotClear", CmdSlotClear, c.Cmd["SlotClear"])
	check("cmd ScreenMode", CmdScreenMode, c.Cmd["ScreenMode"])
	check("cmd FrameChunk", CmdVideoChunk, c.Cmd["FrameChunk"])
	check("cmd FrameAck", CmdFrameAck, c.Cmd["FrameAck"])
	check("result Shown", AckShown, c.FrameResult["Shown"])
	check("result Dropped", AckDropped, c.FrameResult["Dropped"])
	check("seq mod", 128, c.SeqMod)
	check("sysex chunk bytes", VideoChunkBytes, c.SysexChunkBytes)
	check("video width", ScreenWidth, c.Video.Width)
	check("video height", ScreenHeight, c.Video.Height)
	check("video visible height", ScreenVisibleHeight, c.Video.VisibleHeight)
	if c.VideoWsURL != VideoURL {
		t.Errorf("video socket: daemon %s, app %s", VideoURL, c.VideoWsURL)
	}
	if len(c.FrameResult) != 2 {
		t.Errorf("the app has %d frame results, the daemon knows 2: %v", len(c.FrameResult), c.FrameResult)
	}
	check("mode Legends", ModeLegends, c.ScreenMode["Legends"])
	check("mode Video", ModeVideo, c.ScreenMode["Video"])
	check("format Jpeg", FormatJpeg, c.FrameFormat["Jpeg"])
	check("cmd ScreenAccent", CmdAccent, c.Cmd["ScreenAccent"])
	check("cmd Overlay", CmdOverlay, c.Cmd["Overlay"])
	check("overlay max", OverlayMax, c.OverlayMax)
	check("mode Picture", ModePicture, c.ScreenMode["Picture"])
	check("mode Legends8", ModeLegends8, c.ScreenMode["Legends8"])
	if len(c.ScreenMode) != 4 {
		t.Errorf("the app has %d screen modes, the daemon knows 4: %v", len(c.ScreenMode), c.ScreenMode)
	}
	if len(c.Cmd) != 11 {
		t.Errorf("the app has %d commands, the daemon knows 11: %v", len(c.Cmd), c.Cmd)
	}
	if len(c.FrameFormat) != 1 {
		t.Errorf("the app has %d frame formats, the daemon knows 1: %v", len(c.FrameFormat), c.FrameFormat)
	}
	if !bytes.Equal(SysexHeader[:], b(c.RawSysexHeader)) {
		t.Errorf("sysex header: daemon % x, app % x", SysexHeader[:], b(c.RawSysexHeader))
	}
	if !bytes.Equal(FrameMagic[:], b(c.FrameMagic)) {
		t.Errorf("frame magic: daemon % x, app % x", FrameMagic[:], b(c.FrameMagic))
	}
}

func TestDaemonDecodesEveryAppMessageAsTheAppDoes(t *testing.T) {
	for _, v := range loadVectors(t).AppToDevice {
		m, ok := DecodeSysex(b(v.Bytes))
		if !ok {
			t.Errorf("%s: daemon could not decode % x", v.Name, b(v.Bytes))
			continue
		}
		d := v.Decoded
		if m.Kind.String() != d.Cmd {
			t.Errorf("%s: kind %s, app says %s", v.Name, m.Kind, d.Cmd)
			continue
		}
		switch m.Kind {
		case KindSlotLegend:
			if m.Slot != d.Slot || m.Label != d.Label || len(d.RGB) != 3 ||
				int(m.RGB[0]) != d.RGB[0] || int(m.RGB[1]) != d.RGB[1] || int(m.RGB[2]) != d.RGB[2] {
				t.Errorf("%s: daemon %+v, app %+v", v.Name, m, d)
			}
		case KindSlotValue:
			if m.Slot != d.Slot || m.Position != d.Position || m.Text != d.Text {
				t.Errorf("%s: daemon %+v, app %+v", v.Name, m, d)
			}
		case KindSlotClear:
			if m.Slot != d.Slot {
				t.Errorf("%s: daemon %+v, app %+v", v.Name, m, d)
			}
		case KindScreenMode:
			if m.Screen != d.Screen || m.Mode != d.Mode || m.Title != d.Title {
				t.Errorf("%s: daemon %+v, app %+v", v.Name, m, d)
			}
		case KindScreenAccent, KindOverlay:
			if m.Screen != d.Screen || m.Text != d.Text || len(d.RGB) != 3 ||
				int(m.RGB[0]) != d.RGB[0] || int(m.RGB[1]) != d.RGB[1] || int(m.RGB[2]) != d.RGB[2] {
				t.Errorf("%s: daemon %+v, app %+v", v.Name, m, d)
			}
		case KindLeds:
			if m.First != d.First || !bytes.Equal(m.Data, b(d.LedBytes)) {
				t.Errorf("%s: daemon first %d % x, app first %d % x", v.Name, m.First, m.Data, d.First, b(d.LedBytes))
			}
		}
	}
}

func TestDaemonEncodesWhatTheAppDecodes(t *testing.T) {
	sawHello, sawEncoder, sawAck, sawNav, sawButton, sawPad := false, false, false, false, false, false
	for _, v := range loadVectors(t).DeviceToApp {
		want := b(v.Bytes)
		switch v.Decoded.Kind {
		case "hello":
			sawHello = true
			if v.Decoded.Version != Version {
				t.Errorf("%s: app decoded version %d", v.Name, v.Decoded.Version)
			}
			if got := HelloReply(); !bytes.Equal(got, want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		case "encoder":
			sawEncoder = true
			got := EncoderCCs(v.Decoded.Slot, v.Decoded.Delta)
			if len(got) != 1 || !bytes.Equal(got[0], want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		case "nav":
			sawNav = true
			if got := NavTurn(v.Decoded.Delta); !bytes.Equal(got, want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		case "button":
			sawButton = true
			if got := ButtonNote(v.Decoded.ID, v.Decoded.Down); !bytes.Equal(got, want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		case "pad":
			sawPad = true
			if got := PadNote(v.Decoded.Pad, v.Decoded.Down, v.Decoded.Velocity); !bytes.Equal(got, want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		case "frameAck":
			sawAck = true
			if got := FrameAck(v.Decoded.Screen, v.Decoded.Seq, v.Decoded.Result); !bytes.Equal(got, want) {
				t.Errorf("%s: daemon % x, app expects % x", v.Name, got, want)
			}
		default:
			t.Errorf("%s: unknown kind %q", v.Name, v.Decoded.Kind)
		}
	}
	if !sawHello || !sawEncoder || !sawAck || !sawNav || !sawButton || !sawPad {
		t.Fatalf("vectors lack a kind: hello %v, encoder %v, ack %v, nav %v, button %v, pad %v",
			sawHello, sawEncoder, sawAck, sawNav, sawButton, sawPad)
	}
}

func TestDaemonReadsEveryAppFrame(t *testing.T) {
	for _, v := range loadVectors(t).Frames {
		packet := b(v.Bytes)
		if got := PackFrame(v.Screen, v.Format, v.Width, v.Height, v.Seq, b(v.Payload)); !bytes.Equal(got, packet) {
			t.Errorf("%s: PackFrame % x, app % x", v.Name, got, packet)
		}
		var seen []FrameHeader
		var payloads [][]byte
		s := FrameStream{OnFrame: func(h FrameHeader, p []byte) {
			seen = append(seen, h)
			payloads = append(payloads, append([]byte{}, p...))
		}}
		_, _ = s.Write(packet)
		if len(seen) != 1 {
			t.Fatalf("%s: %d frames from one packet", v.Name, len(seen))
		}
		h := seen[0]
		if h.Screen != v.Screen || h.Format != v.Format || h.Width != v.Width || h.Height != v.Height || h.Seq != v.Header.Seq || h.Length != len(v.Payload) {
			t.Errorf("%s: header %+v", v.Name, h)
		}
		if !bytes.Equal(payloads[0], b(v.Payload)) {
			t.Errorf("%s: payload % x", v.Name, payloads[0])
		}
	}
}

func TestPackingMatchesTheApp(t *testing.T) {
	for _, v := range loadVectors(t).Packing {
		raw, packed := b(v.Raw), b(v.Packed)
		if got := Pack7(raw); !bytes.Equal(got, packed) {
			t.Errorf("pack % x: daemon % x, app % x", raw, got, packed)
		}
		if got := Unpack7(packed); !bytes.Equal(got, raw) {
			t.Errorf("unpack % x: daemon % x, app % x", packed, got, raw)
		}
	}
}

func TestDaemonReassemblesTheAppsChunks(t *testing.T) {
	for _, v := range loadVectors(t).Chunked {
		mine := ChunkFrame(v.Screen, v.Seq, b(v.Packet))
		if len(mine) != len(v.Chunks) {
			t.Errorf("%s: daemon cuts %d chunks, app %d", v.Name, len(mine), len(v.Chunks))
		}
		for i := range min(len(mine), len(v.Chunks)) {
			if !bytes.Equal(mine[i], b(v.Chunks[i].Bytes)) {
				t.Errorf("%s chunk %d: daemon % x, app % x", v.Name, i, mine[i], b(v.Chunks[i].Bytes))
			}
		}
		var got []byte
		var abandoned int
		a := ChunkAssembler{
			OnPacket:  func(screen, seq int, p []byte) { got = p },
			OnAbandon: func(int, int) { abandoned++ },
		}
		for i, c := range v.Chunks {
			m, ok := DecodeSysex(b(c.Bytes))
			d := c.Decoded
			if !ok || m.Kind != KindVideoChunk || d.Cmd != "frameChunk" {
				t.Fatalf("%s chunk %d: daemon %v %v, app %q", v.Name, i, ok, m.Kind, d.Cmd)
			}
			if m.Screen != d.Screen || m.Seq != d.Seq || m.Chunk != d.Index || m.Count != d.Count || !bytes.Equal(m.Data, b(d.Bytes)) {
				t.Errorf("%s chunk %d: daemon %d/%d/%d/%d % x, app %+v", v.Name, i, m.Screen, m.Seq, m.Chunk, m.Count, m.Data, d)
			}
			a.Add(m)
		}
		if !bytes.Equal(got, b(v.Packet)) || abandoned != 0 {
			t.Errorf("%s: reassembled %d bytes (abandoned %d), want the %d-byte packet", v.Name, len(got), abandoned, len(v.Packet))
		}
	}
}
