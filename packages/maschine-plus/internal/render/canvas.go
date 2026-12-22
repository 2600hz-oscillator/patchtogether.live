// Package render draws one Maschine+ display: the legends of its four
// encoders, or a video frame with the legends as an overlay strip.
//
// Pixels are 0x00RRGGBB, the displays' framebuffer format (XRGB8888). The
// driver converts them to the panels' RGB565, so fine gradients band.
package render

import (
	"encoding/binary"
	"image"
	"image/color"

	"patchtogether.live/maschine-plus/internal/protocol"
)

// The size of one display, and the rows a reader can see: the case covers the
// bottom two pixel rows, so nothing legible goes at y >= VisibleHeight.
const (
	Width         = protocol.ScreenWidth
	Height        = protocol.ScreenHeight
	VisibleHeight = protocol.ScreenVisibleHeight
)

// Canvas is one display's pixels, row-major, no padding.
type Canvas struct {
	Pix []uint32
}

// NewCanvas returns a black display-sized canvas.
func NewCanvas() *Canvas { return &Canvas{Pix: make([]uint32, Width*Height)} }

// RGB packs a colour.
func RGB(r, g, b uint8) uint32 { return uint32(r)<<16 | uint32(g)<<8 | uint32(b) }

// Fill paints a rectangle, clipped to the canvas.
func (c *Canvas) Fill(x0, y0, x1, y1 int, col uint32) {
	x0, y0, x1, y1 = clip(x0, y0, x1, y1)
	for y := y0; y < y1; y++ {
		row := c.Pix[y*Width : (y+1)*Width]
		for x := x0; x < x1; x++ {
			row[x] = col
		}
	}
}

// Darken scales a rectangle's colours by keep/256.
func (c *Canvas) Darken(x0, y0, x1, y1 int, keep uint32) {
	x0, y0, x1, y1 = clip(x0, y0, x1, y1)
	for y := y0; y < y1; y++ {
		row := c.Pix[y*Width : (y+1)*Width]
		for x := x0; x < x1; x++ {
			p := row[x]
			r := (p >> 16 & 0xff) * keep >> 8
			g := (p >> 8 & 0xff) * keep >> 8
			b := (p & 0xff) * keep >> 8
			row[x] = r<<16 | g<<8 | b
		}
	}
}

// CopyFrom copies another canvas.
func (c *Canvas) CopyFrom(o *Canvas) { copy(c.Pix, o.Pix) }

// At32 reads one pixel (0 outside).
func (c *Canvas) At32(x, y int) uint32 {
	if x < 0 || y < 0 || x >= Width || y >= Height {
		return 0
	}
	return c.Pix[y*Width+x]
}

// PutXRGB writes the canvas into a framebuffer-shaped byte slice: XRGB8888
// little-endian (bytes B, G, R, 0), stride bytes per row.
func (c *Canvas) PutXRGB(dst []byte, stride int) {
	for y := 0; y < Height; y++ {
		row := dst[y*stride : y*stride+Width*4]
		src := c.Pix[y*Width : (y+1)*Width]
		for x, p := range src {
			binary.LittleEndian.PutUint32(row[x*4:], p&0xffffff)
		}
	}
}

// image.Image, for PNG snapshots in the fake backend.

// ColorModel implements image.Image.
func (c *Canvas) ColorModel() color.Model { return color.RGBAModel }

// Bounds implements image.Image.
func (c *Canvas) Bounds() image.Rectangle { return image.Rect(0, 0, Width, Height) }

// At implements image.Image.
func (c *Canvas) At(x, y int) color.Color {
	p := c.At32(x, y)
	return color.RGBA{R: uint8(p >> 16), G: uint8(p >> 8), B: uint8(p), A: 0xff}
}

func clip(x0, y0, x1, y1 int) (int, int, int, int) {
	if x0 < 0 {
		x0 = 0
	}
	if y0 < 0 {
		y0 = 0
	}
	if x1 > Width {
		x1 = Width
	}
	if y1 > Height {
		y1 = Height
	}
	return x0, y0, x1, y1
}
