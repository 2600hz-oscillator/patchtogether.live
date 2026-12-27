package daemon_test

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"net"
	"net/http"
	"testing"
	"time"

	"patchtogether.live/maschine-plus/internal/daemon"
	"patchtogether.live/maschine-plus/internal/fake"
	"patchtogether.live/maschine-plus/internal/link"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

type rig struct {
	d     *daemon.Daemon
	panel *fake.Panel
	disp  *fake.Display
	midi  *fake.Pipe
	wsURL string
}

func start(t *testing.T) *rig {
	t.Helper()
	r := &rig{panel: fake.NewPanel(), disp: fake.NewDisplay(), midi: fake.NewPipe()}
	r.d = daemon.New(daemon.Options{Panel: r.panel, Display: r.disp, MIDI: r.midi, MaxFPS: 1000})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- r.d.Run(ctx) }()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle(link.Path, &link.Server{Origins: link.NewOriginPolicy(nil), OnFrame: r.d.HandleFrame})
	hs := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = hs.Serve(ln) }()
	r.wsURL = "ws://" + ln.Addr().String() + link.Path
	t.Cleanup(func() {
		_ = hs.Close()
		cancel()
		if err := <-done; err != nil {
			t.Errorf("daemon: %v", err)
		}
	})
	// every run starts with the announcement, before anything else is sent
	if got := r.sent(t); !bytes.Equal(got, protocol.HelloReply()) {
		t.Fatalf("the first message is % x, want the HELLO reply", got)
	}
	return r
}

// until polls an observable condition (never a fixed delay) with a deadline.
func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

func (r *rig) sent(t *testing.T) []byte {
	t.Helper()
	select {
	case b := <-r.midi.Sent():
		return b
	case <-time.After(5 * time.Second):
		t.Fatal("the daemon sent nothing")
		return nil
	}
}

func sx(cmd byte, payload ...byte) []byte {
	b := append([]byte{}, protocol.SysexHeader[:]...)
	return append(append(append(b, cmd), payload...), 0xf7)
}

func TestHandshakeLegendsAndEncodersRoundTrip(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	if got := r.sent(t); !bytes.Equal(got, protocol.HelloReply()) {
		t.Fatalf("hello reply % x", got)
	}
	// legend + value on encoder 5 (right screen), split across writes
	legend := sx(protocol.CmdSlotLegend, 5, 1, 127, 0, 0, 0, 0, 'C', 'u', 't')
	r.midi.Send(legend[:4])
	r.midi.Send(legend[4:])
	r.midi.Send(sx(protocol.CmdSlotValue, 5, 0x7f, 0x7f, '9', '9', '%'))
	until(t, "the legend to land", func() bool {
		s := r.d.State().Slots[5]
		return s.Label == "Cut" && s.Text == "99%" && s.Position == protocol.PositionMax && s.RGB == [3]uint8{255, 0, 0}
	})
	// the right screen draws the slot's colour bar under column 1 (encoder 5)
	until(t, "the right screen to show the red bar", func() bool {
		return r.disp.Snapshot(1).At32(120+60, 242) == render.RGB(255, 0, 0)
	})
	if r.disp.Snapshot(0).At32(180, 242) == render.RGB(255, 0, 0) {
		t.Fatal("encoder 5's legend leaked onto the left screen")
	}

	r.panel.Turn(5, 6)
	r.panel.Turn(0, -1)
	want := [][]byte{{0xb0, 19, 4}, {0xb0, 19, 2}, {0xb0, 14, 127}}
	for i, w := range want {
		if got := r.sent(t); !bytes.Equal(got, w) {
			t.Fatalf("cc %d: % x, want % x", i, got, w)
		}
	}

	r.midi.Send(sx(protocol.CmdSlotClear, 5))
	until(t, "the clear", func() bool { return !r.d.State().Slots[5].Assigned })
	r.midi.Send(sx(protocol.CmdSlotClear, 9)) // no such slot: ignored, nothing breaks
	r.midi.Send(sx(protocol.CmdHello))
	if got := r.sent(t); !bytes.Equal(got, protocol.HelloReply()) {
		t.Fatalf("second hello reply % x", got)
	}
	until(t, "a second hello to start afresh", func() bool { return r.d.State().Hellos == 2 })
}

func solidJPEG(t *testing.T, w, h int, c color.RGBA) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, 0xff
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func near(p uint32, c color.RGBA) bool {
	d := func(a, b uint8) int {
		if a > b {
			return int(a - b)
		}
		return int(b - a)
	}
	return d(uint8(p>>16), c.R) < 12 && d(uint8(p>>8), c.G) < 12 && d(uint8(p), c.B) < 12
}

func TestVideoOverTheSocketReachesOnlyItsScreen(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	r.sent(t)
	r.midi.Send(sx(protocol.CmdScreenMode, 0, protocol.ModeVideo, 'R', 'B', 'X'))
	r.midi.Send(sx(protocol.CmdSlotLegend, 0, 0, 0, 1, 127, 0, 0, 'G', 'a', 'i', 'n'))
	until(t, "video mode", func() bool { return r.d.State().Screens[0].Mode == protocol.ModeVideo })

	c, _, err := link.Dial(r.wsURL, "https://patchtogether.live")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	blue := color.RGBA{0x20, 0x40, 0xe0, 0xff}
	if err := c.SendBinary(protocol.PackFrame(0, protocol.FormatJpeg, 480, 272, 0, solidJPEG(t, 480, 272, blue))); err != nil {
		t.Fatal(err)
	}
	until(t, "the frame on the left screen", func() bool { return near(r.disp.Snapshot(0).At32(240, 120), blue) })
	// legends still show, in the strip over the video
	until(t, "the legend strip", func() bool { return r.d.Stats().Screens[0].FramesDecoded == 1 })
	strip := r.disp.Snapshot(0).At32(240, 120+120) // inside the darkened strip
	if near(strip, blue) {
		t.Fatal("no legend strip over the video")
	}
	// the right screen is in legends mode: the frame must not appear there
	if near(r.disp.Snapshot(1).At32(240, 120), blue) {
		t.Fatal("the left screen's frame appeared on the right")
	}
	// a smaller frame is stretched to the whole screen
	green := color.RGBA{0x10, 0xd0, 0x30, 0xff}
	if err := c.SendBinary(protocol.PackFrame(0, protocol.FormatJpeg, 120, 68, 0, solidJPEG(t, 120, 68, green))); err != nil {
		t.Fatal(err)
	}
	until(t, "the stretched frame", func() bool {
		s := r.disp.Snapshot(0)
		return near(s.At32(2, 40), green) && near(s.At32(477, 200), green)
	})
	// garbage and a wrong format are counted, never drawn, and never stop the socket
	_ = c.SendBinary([]byte("not a frame at all"))
	_ = c.SendBinary(protocol.PackFrame(0, 9, 480, 272, 0, []byte{1, 2, 3}))
	_ = c.SendBinary(protocol.PackFrame(1, protocol.FormatJpeg, 480, 272, 0, []byte("not a jpeg")))
	until(t, "the bad frames to be counted", func() bool {
		st := r.d.Stats().Screens
		return st[0].FramesRejected == 1 && st[1].DecodeErrors == 1
	})
	// the covered rows are always black
	if p := r.disp.Snapshot(0).At32(100, 271); p != 0 {
		t.Fatalf("row 271 is %06x, want black", p)
	}
}

// acks reads FRAME ACKs from the daemon's MIDI output until want of them have
// arrived, skipping anything else.
func (r *rig) acks(t *testing.T, want int) []protocol.Message {
	t.Helper()
	var out []protocol.Message
	for len(out) < want {
		b := r.sent(t)
		if len(b) == 10 && b[5] == protocol.CmdFrameAck {
			out = append(out, protocol.Message{Screen: int(b[6]), Seq: int(b[7]), Mode: int(b[8])}) // Mode holds the result
		}
	}
	return out
}

func frame(screen, seq int, c color.RGBA, t *testing.T) (protocol.FrameHeader, []byte) {
	return protocol.FrameHeader{Screen: screen, Format: protocol.FormatJpeg, Width: 480, Height: 272, Seq: seq}, solidJPEG(t, 480, 272, c)
}

func TestEveryFrameGetsExactlyOneAckAndTheNewestIsShown(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	r.sent(t)
	r.midi.Send(sx(protocol.CmdScreenMode, 1, protocol.ModeVideo))
	until(t, "video mode", func() bool { return r.d.State().Screens[1].Mode == protocol.ModeVideo })
	red := color.RGBA{0xe0, 0x10, 0x10, 0xff}
	last := color.RGBA{0xf0, 0xf0, 0x10, 0xff}
	const n = 31
	for i := 0; i < n-1; i++ {
		r.d.HandleFrame(frame(1, i, red, t))
	}
	r.d.HandleFrame(frame(1, n-1, last, t))
	acks := r.acks(t, n)
	seen := map[int]int{}
	for _, a := range acks {
		if a.Screen != 1 {
			t.Fatalf("ack for screen %d", a.Screen)
		}
		seen[a.Seq]++
		if a.Seq == n-1 && a.Mode != protocol.AckShown {
			t.Fatalf("the newest frame was acked %d, want shown", a.Mode)
		}
	}
	for i := 0; i < n; i++ {
		if seen[i] != 1 {
			t.Fatalf("seq %d acked %d times; every frame is acked exactly once: %v", i, seen[i], seen)
		}
	}
	until(t, "the newest frame on the panel", func() bool { return near(r.disp.Snapshot(1).At32(240, 120), last) })
	st := r.d.Stats().Screens[1]
	if st.FramesReceived != n || st.AcksShown+st.AcksDropped != n || st.AcksShown < 1 {
		t.Fatalf("counters %+v", st)
	}
}

func TestAFrameForALegendsScreenIsAckedDropped(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	r.sent(t)
	r.d.HandleFrame(frame(0, 7, color.RGBA{0, 0xff, 0, 0xff}, t))
	if a := r.acks(t, 1)[0]; a.Seq != 7 || a.Mode != protocol.AckDropped {
		t.Fatalf("ack %+v, want seq 7 dropped", a)
	}
	r.d.HandleFrame(protocol.FrameHeader{Screen: 0, Format: 2, Width: 480, Height: 272, Seq: 8}, []byte{1})
	r.d.HandleFrame(protocol.FrameHeader{Screen: 0, Format: protocol.FormatJpeg, Width: 480, Height: 272, Seq: 9}, []byte("no"))
	got := r.acks(t, 2)
	if got[0].Seq != 8 || got[0].Mode != protocol.AckDropped || got[1].Seq != 9 || got[1].Mode != protocol.AckDropped {
		t.Fatalf("acks %+v, want 8 and 9 dropped", got)
	}
}

func TestVideoOverSysexChunks(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	r.sent(t)
	r.midi.Send(sx(protocol.CmdScreenMode, 1, protocol.ModeVideo))
	until(t, "video mode", func() bool { return r.d.State().Screens[1].Mode == protocol.ModeVideo })
	purple := color.RGBA{0x90, 0x20, 0xc0, 0xff}
	h, jpg := frame(1, 41, purple, t)
	chunks := protocol.ChunkFrame(1, 41, protocol.PackFrame(1, h.Format, h.Width, h.Height, 41, jpg))
	if len(chunks) < 2 {
		t.Fatalf("want a multi-chunk frame, got %d chunks", len(chunks))
	}
	// an unfinished frame first: seq 40 gets one chunk, then 41 starts
	early := protocol.ChunkFrame(1, 40, protocol.PackFrame(1, h.Format, h.Width, h.Height, 40, jpg))
	r.midi.Send(early[0])
	for _, c := range chunks {
		r.midi.Send(c[:len(c)/2]) // arrive split, as a MIDI port delivers them
		r.midi.Send(c[len(c)/2:])
	}
	got := r.acks(t, 2)
	if got[0].Seq != 40 || got[0].Mode != protocol.AckDropped || got[1].Seq != 41 || got[1].Mode != protocol.AckShown {
		t.Fatalf("acks %+v, want 40 dropped then 41 shown", got)
	}
	if !near(r.disp.Snapshot(1).At32(240, 120), purple) {
		t.Fatal("the chunked frame is not on the right screen")
	}
	if st := r.d.Stats().Screens[1]; st.ChunkedDropped != 1 || st.FramesDecoded != 1 {
		t.Fatalf("counters %+v", st)
	}
}

func TestButtonsPadsAndTheNavEncoderReachTheApp(t *testing.T) {
	r := start(t)
	r.panel.Press(56, true)  // CHANNEL
	r.panel.Press(56, false) //
	r.panel.Hit(0, true, 100)
	r.panel.Hit(0, false, 0)
	r.panel.Nav(-2)
	want := [][]byte{
		{0x91, 56, 127}, {0x81, 56, 0},
		{0x92, 0, 100}, {0x82, 0, 0},
		{0xb0, protocol.NavCC, 126},
	}
	for i, w := range want {
		if got := r.sent(t); !bytes.Equal(got, w) {
			t.Fatalf("message %d: % x, want % x", i, got, w)
		}
	}
	if r.panel.Press(32, true) {
		t.Fatal("the mic flag was accepted as a button")
	}
}

func TestLedRunsLandAndHelloLeavesThemLit(t *testing.T) {
	r := start(t)
	until(t, "the LEDs to be cleared at start", func() bool { _, n := r.panel.LEDs(); return n >= 1 })
	// pads 5 and 6 bright red, then a run that runs off the end
	r.midi.Send(sx(protocol.CmdLeds, byte(protocol.LEDPad+5), 1<<2|2, 1<<2|2))
	r.midi.Send(sx(protocol.CmdLeds, byte(protocol.LEDCount-1), 31<<2|3, 0x55))
	until(t, "the LEDs to land", func() bool {
		l, _ := r.panel.LEDs()
		return l[protocol.LEDPad+5] == 6 && l[protocol.LEDPad+6] == 6 && l[protocol.LEDCount-1] == 31<<2|3
	})
	if got := r.d.LEDs(); got[protocol.LEDPad+4] != 0 || got[0] != 0 {
		t.Fatalf("an LED outside the runs was set: pad 4 %#x, LED 0 %#x", got[protocol.LEDPad+4], got[0])
	}
	r.midi.Send(sx(protocol.CmdHello))
	if got := r.sent(t); !bytes.Equal(got, protocol.HelloReply()) {
		t.Fatalf("hello reply % x", got)
	}
	// Both are read in order, so once the next LED lands, HELLO is done with:
	// the lights it found are still on.
	r.midi.Send(sx(protocol.CmdLeds, 0, 5))
	until(t, "the next LED to land", func() bool { l, _ := r.panel.LEDs(); return l[0] == 5 })
	if l, _ := r.panel.LEDs(); l[protocol.LEDPad+5] != 6 || l[protocol.LEDPad+6] != 6 || l[protocol.LEDCount-1] != 31<<2|3 {
		t.Fatalf("HELLO changed the lights: %v", l)
	}
}

func TestAReopenedPortIsAnnounced(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdHello))
	r.sent(t)
	r.midi.Reopen()
	if got := r.sent(t); !bytes.Equal(got, protocol.HelloReply()) {
		t.Fatalf("after the port came back: % x, want the HELLO reply", got)
	}
}

// The app answers the announcement by drawing, with no HELLO of its own. The
// screens must take that as an app being there.
func TestAnAppThatOnlyDrawsIsShown(t *testing.T) {
	r := start(t)
	r.midi.Send(sx(protocol.CmdScreenMode, 1, protocol.ModeLegends, 'L', '1'))
	r.midi.Send(sx(protocol.CmdSlotLegend, 0, 1, 127, 0, 0, 0, 0, 'C', 'u', 't'))
	until(t, "the red bar on the left screen", func() bool {
		return r.disp.Snapshot(0).At32(60, 242) == render.RGB(255, 0, 0)
	})
	if s := r.d.State(); !s.Connected || s.Hellos != 0 {
		t.Fatalf("connected %v after %d hellos, want connected after none", s.Connected, s.Hellos)
	}
}
