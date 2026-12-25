package fake

import (
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"strconv"
	"strings"

	"patchtogether.live/maschine-plus/internal/daemon"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

// Debug serves the fake device's insides over HTTP, for the round-trip
// harness and for looking at the screens in a browser. It exists only in the
// fake backend; the device backend never serves it.
//
//	GET  /debug/state                      what the app told the device, and the counters
//	GET  /debug/screen/0.png               a screen as a PNG (0 left, 1 right)
//	GET  /debug/pixel?screen=0&x=10&y=20   one pixel as "#rrggbb"
//	POST /debug/turn?slot=3&detents=-2     turn an encoder
//	POST /debug/nav?detents=1              turn the 4-D encoder
//	POST /debug/press?button=56&down=1     press (down=1) or release (down=0) a button
//	POST /debug/hit?pad=0&velocity=100     hit a pad (velocity 0 releases it)
type Debug struct {
	Daemon  *daemon.Daemon
	Panel   *Panel
	Display *Display
	// Sockets reports the open video sockets.
	Sockets func() int
}

func (d *Debug) screen(w http.ResponseWriter, s string) (int, bool) {
	n, err := strconv.Atoi(s)
	if err != nil || n < 0 || n >= protocol.Screens {
		http.Error(w, "screen must be 0 or 1", http.StatusBadRequest)
		return 0, false
	}
	return n, true
}

// ServeHTTP implements http.Handler.
func (d *Debug) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	switch {
	case r.URL.Path == "/debug/state" && r.Method == http.MethodGet:
		sockets := 0
		if d.Sockets != nil {
			sockets = d.Sockets()
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"state":    d.Daemon.State(),
			"stats":    d.Daemon.Stats(),
			"presents": [2]int{d.Display.Presents(0), d.Display.Presents(1)},
			"leds":     ledList(d.Panel),
			"sockets":  sockets,
		})
	case strings.HasPrefix(r.URL.Path, "/debug/screen/") && strings.HasSuffix(r.URL.Path, ".png"):
		n, ok := d.screen(w, strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/debug/screen/"), ".png"))
		if !ok {
			return
		}
		w.Header().Set("Content-Type", "image/png")
		_ = png.Encode(w, d.Display.Snapshot(n))
	case r.URL.Path == "/debug/pixel" && r.Method == http.MethodGet:
		n, ok := d.screen(w, q.Get("screen"))
		if !ok {
			return
		}
		x, errX := strconv.Atoi(q.Get("x"))
		y, errY := strconv.Atoi(q.Get("y"))
		if errX != nil || errY != nil || x < 0 || y < 0 || x >= render.Width || y >= render.Height {
			http.Error(w, "x and y must be inside the screen", http.StatusBadRequest)
			return
		}
		p := d.Display.Snapshot(n).At32(x, y)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"rgb": fmt.Sprintf("#%06x", p)})
	case r.URL.Path == "/debug/turn" && r.Method == http.MethodPost:
		slot, errS := strconv.Atoi(q.Get("slot"))
		det, errD := strconv.Atoi(q.Get("detents"))
		if errS != nil || errD != nil || !d.Panel.Turn(slot, det) {
			http.Error(w, "slot must be 0..7 and detents a number", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case r.URL.Path == "/debug/nav" && r.Method == http.MethodPost:
		det, err := strconv.Atoi(q.Get("detents"))
		if err != nil {
			http.Error(w, "detents must be a number", http.StatusBadRequest)
			return
		}
		d.Panel.Nav(det)
		w.WriteHeader(http.StatusNoContent)
	case r.URL.Path == "/debug/press" && r.Method == http.MethodPost:
		b, err := strconv.Atoi(q.Get("button"))
		if err != nil || !d.Panel.Press(b, q.Get("down") != "0") {
			http.Error(w, "button must be one of NI's button numbers", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	case r.URL.Path == "/debug/hit" && r.Method == http.MethodPost:
		pad, errP := strconv.Atoi(q.Get("pad"))
		vel, errV := strconv.Atoi(q.Get("velocity"))
		if errP != nil || errV != nil || !d.Panel.Hit(pad, vel > 0, vel) {
			http.Error(w, "pad must be 0..15 and velocity a number", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}

// ledList is the LED bytes as plain numbers, for JSON.
func ledList(p *Panel) []int {
	leds, _ := p.LEDs()
	out := make([]int, len(leds))
	for i, b := range leds {
		out[i] = int(b)
	}
	return out
}
