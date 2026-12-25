package render

import (
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/surface"
)

// View is everything one display shows.
type View struct {
	Screen int
	State  surface.Snapshot
	// Video is the newest decoded frame for this screen, or nil.
	Video *Canvas
	// Hint is shown while no app is connected, e.g. the WebSocket address.
	Hint string
}

var (
	colBackground = RGB(0x10, 0x10, 0x14)
	colHeader     = RGB(0x1c, 0x1c, 0x24)
	colText       = RGB(0xf0, 0xf0, 0xf0)
	colDim        = RGB(0x70, 0x70, 0x78)
	colTrack      = RGB(0x2c, 0x2c, 0x36)
	colRule       = RGB(0x24, 0x24, 0x2c)
)

const (
	headerH = 30
	colW    = Width / protocol.EncodersPerScreen
	stripY  = 228 // video mode: the legends strip, which ends above VisibleHeight
)

var defaultTitles = [protocol.Screens]string{"LEFT", "RIGHT"}

// Draw paints one display.
func Draw(c *Canvas, v View) {
	scr := v.State.Screens[v.Screen]
	title := scr.Title
	if title == "" {
		title = defaultTitles[v.Screen%protocol.Screens]
	}
	accent := colText
	if scr.HasAccent {
		accent = visible(scr.Accent)
	}
	switch {
	case !v.State.Connected:
		drawWaiting(c, v)
	case scr.Mode == protocol.ModeVideo:
		drawVideo(c, v, title, accent, true)
	case scr.Mode == protocol.ModePicture:
		drawVideo(c, v, title, accent, false)
	case scr.Mode == protocol.ModeLegends8:
		drawLegends8(c, v, title, accent)
	default:
		drawLegends(c, v, title, accent)
	}
	if v.State.Connected && scr.Overlay != "" {
		drawOverlay(c, scr.Overlay, visible(scr.OverlayRGB))
	}
	// The covered rows stay black, so nothing is drawn where it cannot be read.
	c.Fill(0, VisibleHeight, Width, Height, 0)
}

func drawWaiting(c *Canvas, v View) {
	c.Fill(0, 0, Width, Height, colBackground)
	c.Fill(0, 0, Width, headerH, colHeader)
	c.Text(8, 2, "PT MASCHINE", colText, 2)
	if v.Screen == 0 {
		c.TextCentered(0, Width, 110, "waiting for", colText, 2)
		c.TextCentered(0, Width, 140, "patchtogether.live", colText, 2)
	} else {
		c.TextCentered(0, Width, 110, "open the Maschine Control", colDim, 1)
		c.TextCentered(0, Width, 126, "module and press Connect", colDim, 1)
		if v.Hint != "" {
			c.TextCentered(0, Width, 160, v.Hint, colDim, 1)
		}
	}
}

func slotsOf(v View) []surface.Slot {
	first := v.Screen * protocol.EncodersPerScreen
	return v.State.Slots[first : first+protocol.EncodersPerScreen]
}

func slotColour(s surface.Slot) uint32 {
	col := RGB(s.RGB[0], s.RGB[1], s.RGB[2])
	if s.RGB[0] < 0x30 && s.RGB[1] < 0x30 && s.RGB[2] < 0x30 {
		return colDim // a black legend colour would vanish on the background
	}
	return col
}

func fraction(s surface.Slot) float64 {
	return float64(s.Position) / float64(protocol.PositionMax)
}

// visible is a colour that can be read on the dark background.
func visible(rgb [3]uint8) uint32 {
	if rgb[0] < 0x30 && rgb[1] < 0x30 && rgb[2] < 0x30 {
		return colDim
	}
	return RGB(rgb[0], rgb[1], rgb[2])
}

// drawOverlay puts a big message in a dark box across the middle.
func drawOverlay(c *Canvas, text string, col uint32) {
	scale := 3
	if TextWidth(text, scale) > Width-24 {
		scale = 2
	}
	w := TextWidth(text, scale) + 32
	if w > Width {
		w = Width
	}
	x0 := (Width - w) / 2
	h := 8*scale + 28
	y0 := (VisibleHeight - h) / 2
	c.Fill(x0, y0, x0+w, y0+h, colHeader)
	c.Fill(x0, y0, x0+w, y0+3, col)
	c.TextCentered(x0, x0+w, y0+16, text, col, scale)
}

func drawLegends(c *Canvas, v View, title string, accent uint32) {
	c.Fill(0, 0, Width, Height, colBackground)
	c.Fill(0, 0, Width, headerH, colHeader)
	c.Text(8, 2, title, accent, 2)
	for i, s := range slotsOf(v) {
		x0, x1 := i*colW, (i+1)*colW
		if i > 0 {
			c.Fill(x0, headerH, x0+1, VisibleHeight, colRule)
		}
		cx := x0 + colW/2
		if !s.Assigned {
			c.TextCentered(x0, x1, 40, "-", colDim, 1)
			c.Arc(cx, 128, 34, 44, 0, colTrack, colTrack)
			continue
		}
		col := slotColour(s)
		c.TextCentered(x0, x1, 40, s.Label, colText, 1)
		c.Arc(cx, 128, 34, 44, fraction(s), colTrack, col)
		if s.HasValue {
			scale := 2
			if TextWidth(s.Text, 2) > colW-4 {
				scale = 1
			}
			c.TextCentered(x0, x1, 188, s.Text, colText, scale)
		}
		c.Fill(x0+6, 236, x1-6, 248, col)
	}
}

// drawLegends8 draws all eight encoders on one screen: 1 to 4 on top, 5 to 8
// below, each a small dial with its label and value.
func drawLegends8(c *Canvas, v View, title string, accent uint32) {
	c.Fill(0, 0, Width, Height, colBackground)
	c.Fill(0, 0, Width, headerH, colHeader)
	c.Text(8, 2, title, accent, 2)
	rowH := (VisibleHeight - headerH) / 2
	for i, s := range v.State.Slots {
		row, col := i/protocol.EncodersPerScreen, i%protocol.EncodersPerScreen
		x0, x1 := col*colW, (col+1)*colW
		y0 := headerH + row*rowH
		if col > 0 {
			c.Fill(x0, y0, x0+1, y0+rowH, colRule)
		}
		if row > 0 && col == 0 {
			c.Fill(0, y0, Width, y0+1, colRule)
		}
		cx, cy := x0+colW/2, y0+rowH/2+2
		if !s.Assigned {
			c.TextCentered(x0, x1, y0+6, "-", colDim, 1)
			c.Arc(cx, cy, 20, 27, 0, colTrack, colTrack)
			continue
		}
		col8 := slotColour(s)
		c.TextCentered(x0, x1, y0+6, s.Label, colText, 1)
		c.Arc(cx, cy, 20, 27, fraction(s), colTrack, col8)
		if s.HasValue {
			c.TextCentered(x0, x1, y0+rowH-18, s.Text, colText, 1)
		}
	}
}

func drawVideo(c *Canvas, v View, title string, accent uint32, strip bool) {
	if v.Video != nil {
		c.CopyFrom(v.Video)
	} else {
		c.Fill(0, 0, Width, Height, 0)
		c.TextCentered(0, Width, 110, "waiting for video", colDim, 2)
	}
	c.Darken(0, 0, TextWidth(title, 1)+12, 20, 90)
	c.Text(6, 4, title, accent, 1)
	if !strip {
		return
	}

	c.Darken(0, stripY, Width, VisibleHeight, 70)
	for i, s := range slotsOf(v) {
		x0, x1 := i*colW, (i+1)*colW
		if !s.Assigned {
			continue
		}
		col := slotColour(s)
		c.TextCentered(x0, x1, stripY+2, s.Label, col, 1)
		if s.HasValue {
			c.TextCentered(x0, x1, stripY+16, s.Text, colText, 1)
		}
		bx0, bx1 := x0+8, x1-8
		c.Fill(bx0, 262, bx1, 266, colTrack)
		c.Fill(bx0, 262, bx0+int(float64(bx1-bx0)*fraction(s)+0.5), 266, col)
	}
}
