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
		for _, mode := range []int{protocol.ModeLegends, protocol.ModeVideo, protocol.ModePicture, protocol.ModeLegends8} {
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

// count is how many pixels of a screen have exactly this colour.
func count(c *Canvas, col uint32) int {
	n := 0
	for y := 0; y < VisibleHeight; y++ {
		for x := 0; x < Width; x++ {
			if c.At32(x, y) == col {
				n++
			}
		}
	}
	return n
}

func TestEightLegendsAccentOverlayAndPicture(t *testing.T) {
	red, green, blue := RGB(255, 0, 0), RGB(0, 255, 0), RGB(0, 0, 255)
	var st surface.Snapshot
	st.Connected = true
	// encoder 7 (bottom right of the eight) is red; nothing else is
	st.Slots[7] = surface.Slot{Assigned: true, Label: "Mix", RGB: [3]uint8{255, 0, 0}, HasValue: true, Position: protocol.PositionMax, Text: "1"}
	c := NewCanvas()

	st.Screens[1].Mode = protocol.ModeLegends8
	Draw(c, View{Screen: 1, State: st})
	if count(c, red) == 0 {
		t.Fatal("eight legends: encoder 8's dial is not on the right screen")
	}
	// it sits in the bottom-right quarter
	for y := 0; y < VisibleHeight/2; y++ {
		for x := 0; x < Width; x++ {
			if c.At32(x, y) == red {
				t.Fatalf("eight legends: encoder 8 drawn in the top row at (%d,%d)", x, y)
			}
		}
	}
	// positive control: in plain legends mode the left screen does not show it
	st.Screens[0].Mode = protocol.ModeLegends
	Draw(c, View{Screen: 0, State: st})
	if count(c, red) != 0 {
		t.Fatal("encoder 8 leaked onto the left screen in legends mode")
	}

	st.Screens[0].Accent, st.Screens[0].HasAccent = [3]uint8{0, 255, 0}, true
	st.Screens[0].Title = "TIDYVCO"
	Draw(c, View{Screen: 0, State: st})
	if count(c, green) == 0 {
		t.Fatal("the accent did not colour the title")
	}

	st.Screens[0].Overlay, st.Screens[0].OverlayRGB = "KEYBOARD", [3]uint8{0, 0, 255}
	Draw(c, View{Screen: 0, State: st})
	if n := count(c, blue); n < 200 {
		t.Fatalf("the overlay drew %d blue pixels", n)
	}
	if c.At32(Width/2, 2) == blue {
		t.Fatal("the overlay reached the title bar")
	}

	white := NewCanvas()
	white.Fill(0, 0, Width, Height, RGB(255, 255, 255))
	st.Slots[4] = surface.Slot{Assigned: true, Label: "Res", RGB: [3]uint8{255, 0, 0}}
	st.Screens[1] = surface.Screen{Mode: protocol.ModePicture}
	Draw(c, View{Screen: 1, State: st, Video: white})
	if count(c, red) != 0 {
		t.Fatal("picture mode drew a legend strip")
	}
	st.Screens[1].Mode = protocol.ModeVideo
	Draw(c, View{Screen: 1, State: st, Video: white})
	if count(c, red) == 0 {
		t.Fatal("positive control: video mode should draw encoder 5's strip in red")
	}
}
