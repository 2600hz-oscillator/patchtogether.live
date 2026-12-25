package render

import (
	"image"
	"math"

	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

// The face is the 7x13 bitmap font that ships with golang.org/x/image.
const (
	glyphW = 7
	glyphH = 13
)

var face = basicfont.Face7x13

// TextWidth is the width in pixels of s at an integer scale.
func TextWidth(s string, scale int) int { return len(s) * glyphW * scale }

// TextHeight is the line height at an integer scale.
func TextHeight(scale int) int { return glyphH * scale }

// Text draws s with its top-left corner at (x, y), at an integer scale.
func (c *Canvas) Text(x, y int, s string, col uint32, scale int) {
	if s == "" || scale < 1 {
		return
	}
	mask := image.NewAlpha(image.Rect(0, 0, TextWidth(s, 1), glyphH))
	d := font.Drawer{Dst: mask, Src: image.Opaque, Face: face, Dot: fixed.P(0, face.Ascent)}
	d.DrawString(s)
	for my := 0; my < glyphH; my++ {
		for mx := 0; mx < mask.Rect.Dx(); mx++ {
			if mask.Pix[my*mask.Stride+mx] < 0x80 {
				continue
			}
			c.Fill(x+mx*scale, y+my*scale, x+(mx+1)*scale, y+(my+1)*scale, col)
		}
	}
}

// TextCentered draws s centred horizontally in [x0, x1).
func (c *Canvas) TextCentered(x0, x1, y int, s string, col uint32, scale int) {
	c.Text(x0+(x1-x0-TextWidth(s, scale))/2, y, s, col, scale)
}

// Arc draws a knob ring: a 270 degree track from bottom-left round to
// bottom-right, filled clockwise to frac (0..1).
func (c *Canvas) Arc(cx, cy, rIn, rOut int, frac float64, track, fill uint32) {
	if frac < 0 {
		frac = 0
	}
	if frac > 1 {
		frac = 1
	}
	in2, out2 := float64(rIn*rIn), float64(rOut*rOut)
	for y := cy - rOut; y <= cy+rOut; y++ {
		for x := cx - rOut; x <= cx+rOut; x++ {
			dx, dy := float64(x-cx)+0.5, float64(y-cy)+0.5
			d2 := dx*dx + dy*dy
			if d2 < in2 || d2 > out2 {
				continue
			}
			deg := math.Atan2(-dy, dx) * 180 / math.Pi // counter-clockwise from +x
			t := math.Mod(225-deg+720, 360)            // clockwise from the start of the track
			if t > 270 {
				continue
			}
			col := track
			if t <= 270*frac && frac > 0 {
				col = fill
			}
			if x >= 0 && y >= 0 && x < Width && y < Height {
				c.Pix[y*Width+x] = col
			}
		}
	}
}
