package render

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
)

// MaxFrameSide bounds a frame's declared and decoded size, so a hostile or
// broken header cannot make the decoder allocate without limit.
const MaxFrameSide = 2048

// DecodeJPEG decodes one video frame into dst, stretched to the display when
// its size differs (the app sends 480x272, so normally it is a straight copy).
func DecodeJPEG(data []byte, dst *Canvas) error {
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return err
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > MaxFrameSide || cfg.Height > MaxFrameSide {
		return fmt.Errorf("frame is %dx%d", cfg.Width, cfg.Height)
	}
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return err
	}
	b := img.Bounds()
	sw, sh := b.Dx(), b.Dy()
	for y := 0; y < Height; y++ {
		sy := b.Min.Y + y*sh/Height
		row := dst.Pix[y*Width : (y+1)*Width]
		switch im := img.(type) {
		case *image.YCbCr:
			for x := range row {
				sx := b.Min.X + x*sw/Width
				yi, ci := im.YOffset(sx, sy), im.COffset(sx, sy)
				r, g, bb := color.YCbCrToRGB(im.Y[yi], im.Cb[ci], im.Cr[ci])
				row[x] = RGB(r, g, bb)
			}
		case *image.Gray:
			for x := range row {
				v := im.Pix[im.PixOffset(b.Min.X+x*sw/Width, sy)]
				row[x] = RGB(v, v, v)
			}
		default:
			for x := range row {
				r, g, bb, _ := img.At(b.Min.X+x*sw/Width, sy).RGBA()
				row[x] = RGB(uint8(r>>8), uint8(g>>8), uint8(bb>>8))
			}
		}
	}
	return nil
}
