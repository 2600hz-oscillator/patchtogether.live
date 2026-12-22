package render

import (
	"bytes"
	"image"
	"image/jpeg"
	"strings"
	"testing"

	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/surface"
)

func blackBelowVisible(t *testing.T, c *Canvas, what string) {
	t.Helper()
	for y := VisibleHeight; y < Height; y++ {
		for x := 0; x < Width; x++ {
			if p := c.At32(x, y); p != 0 {
				t.Fatalf("%s: (%d,%d) is %06x; the covered rows must stay black", what, x, y, p)
			}
		}
	}
}

func TestEveryScreenLeavesTheCoveredRowsBlack(t *testing.T) {
	white := NewCanvas()
	white.Fill(0, 0, Width, Height, RGB(255, 255, 255))
	var st surface.Snapshot
	for i := range st.Slots {
		st.Slots[i] = surface.Slot{Assigned: true, Label: "L", RGB: [3]uint8{255, 255, 255}, HasValue: true, Position: protocol.PositionMax, Text: "100%"}
	}
	c := NewCanvas()
	for _, connected := range []bool{false, true} {
		for _, mode := range []int{protocol.ModeLegends, protocol.ModeVideo} {
			for screen := 0; screen < protocol.Screens; screen++ {
				st.Connected = connected
				st.Screens[screen].Mode = mode
				c.Fill(0, 0, Width, Height, RGB(255, 0, 255))
				Draw(c, View{Screen: screen, State: st, Video: white})
				blackBelowVisible(t, c, "screen")
			}
		}
	}
}

func TestLegendColourBarsSitUnderTheirEncoders(t *testing.T) {
	var st surface.Snapshot
	st.Connected = true
	st.Slots[6] = surface.Slot{Assigned: true, Label: "Mix", RGB: [3]uint8{0, 200, 255}}
	c := NewCanvas()
	Draw(c, View{Screen: 1, State: st})
	want := RGB(0, 200, 255)
	for col := 0; col < protocol.EncodersPerScreen; col++ {
		got := c.At32(col*120+60, 242) == want
		if got != (col == 2) {
			t.Fatalf("column %d has the bar: %v; only column 2 (encoder 6) should", col, got)
		}
	}
}

func TestJPEGDecodeRefusesOversizeAndGarbage(t *testing.T) {
	if err := DecodeJPEG([]byte("not a jpeg"), NewCanvas()); err == nil {
		t.Fatal("garbage decoded")
	}
	// a real JPEG one pixel wider than the limit is refused on its header
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewGray(image.Rect(0, 0, MaxFrameSide+1, 8)), nil); err != nil {
		t.Fatal(err)
	}
	if err := DecodeJPEG(buf.Bytes(), NewCanvas()); err == nil || !strings.Contains(err.Error(), "frame is 2049x8") {
		t.Fatalf("an oversize frame: %v", err)
	}
	// and a grey one of an odd size stretches over the whole screen
	g := image.NewGray(image.Rect(0, 0, 33, 17))
	for i := range g.Pix {
		g.Pix[i] = 0x80
	}
	buf.Reset()
	if err := jpeg.Encode(&buf, g, &jpeg.Options{Quality: 100}); err != nil {
		t.Fatal(err)
	}
	c := NewCanvas()
	if err := DecodeJPEG(buf.Bytes(), c); err != nil {
		t.Fatal(err)
	}
	for _, xy := range [][2]int{{0, 0}, {479, 0}, {0, 271}, {479, 271}, {240, 136}} {
		if p := c.At32(xy[0], xy[1]); p>>16&0xff < 0x78 || p>>16&0xff > 0x88 || p&0xff != p>>16&0xff {
			t.Fatalf("(%d,%d) is %06x, want mid grey", xy[0], xy[1], p)
		}
	}
}
