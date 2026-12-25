package link

import (
	"bytes"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"

	"patchtogether.live/maschine-plus/internal/protocol"
)

type sink struct {
	mu     sync.Mutex
	frames []protocol.FrameHeader
	got    chan struct{}
}

func (s *sink) onFrame(h protocol.FrameHeader, _ []byte) {
	s.mu.Lock()
	s.frames = append(s.frames, h)
	s.mu.Unlock()
	s.got <- struct{}{}
}

func serve(t *testing.T, srv *Server) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	hs := &http.Server{Handler: srv, ReadHeaderTimeout: 5 * time.Second}
	go func() { _ = hs.Serve(ln) }()
	t.Cleanup(func() { _ = hs.Close() })
	return "ws://" + ln.Addr().String() + Path
}

func waitFrames(t *testing.T, s *sink, n int) []protocol.FrameHeader {
	t.Helper()
	for i := 0; i < n; i++ {
		select {
		case <-s.got:
		case <-time.After(5 * time.Second):
			t.Fatalf("got %d of %d frames", i, n)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]protocol.FrameHeader{}, s.frames...)
}

func TestSocketCarriesFramesWholeSplitAndFragmented(t *testing.T) {
	s := &sink{got: make(chan struct{}, 16)}
	url := serve(t, &Server{Origins: NewOriginPolicy(nil), OnFrame: s.onFrame})
	c, _, err := Dial(url, "https://patchtogether.live")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	a := protocol.PackFrame(0, protocol.FormatJpeg, 480, 272, 0, bytes.Repeat([]byte{7}, 70000))
	b := protocol.PackFrame(1, protocol.FormatJpeg, 480, 272, 0, []byte{1, 2, 3})
	if err := c.SendBinary(a); err != nil { // one packet per message, a 16-bit length
		t.Fatal(err)
	}
	if err := c.SendBinary(b[:5]); err != nil { // a packet split over two messages
		t.Fatal(err)
	}
	if err := c.SendBinary(b[5:]); err != nil {
		t.Fatal(err)
	}
	if err := c.SendFrame(0x2, false, b[:3]); err != nil { // one message in two fragments
		t.Fatal(err)
	}
	if err := c.SendFrame(0x9, true, []byte("ping")); err != nil { // a ping between fragments
		t.Fatal(err)
	}
	if err := c.SendFrame(0x0, true, b[3:]); err != nil {
		t.Fatal(err)
	}
	got := waitFrames(t, s, 3)
	if got[0].Screen != 0 || got[0].Length != 70000 || got[1].Screen != 1 || got[2].Screen != 1 {
		t.Fatalf("frames %+v", got)
	}
	op, payload, err := c.ReadFrame(5 * time.Second)
	if err != nil || op != 0xA || string(payload) != "ping" {
		t.Fatalf("pong: op %x %q %v", op, payload, err)
	}
}

func TestSocketRefusesOtherOriginsAndNone(t *testing.T) {
	s := &sink{got: make(chan struct{}, 1)}
	url := serve(t, &Server{Origins: NewOriginPolicy(nil), OnFrame: s.onFrame})
	for _, o := range []string{"", "https://patchtogether.live.evil.com", "https://example.com"} {
		c, status, err := Dial(url, o)
		if err == nil {
			c.Close()
			t.Fatalf("%q was let in", o)
		}
		if status != http.StatusForbidden {
			t.Fatalf("%q: status %d, want 403", o, status)
		}
	}
}

func TestSocketClosesOnAnOversizeMessage(t *testing.T) {
	s := &sink{got: make(chan struct{}, 1)}
	url := serve(t, &Server{Origins: NewOriginPolicy(nil), OnFrame: s.onFrame, MaxMessage: 1024})
	c, _, err := Dial(url, "http://localhost:5173")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SendBinary(make([]byte, 2048))
	op, payload, err := c.ReadFrame(5 * time.Second)
	if err != nil || op != 0x8 || len(payload) < 2 || payload[0] != 0x03 || payload[1] != 0xf1 {
		t.Fatalf("want a 1009 close, got op %x % x %v", op, payload, err)
	}
}
