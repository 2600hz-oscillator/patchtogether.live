// Package daemon wires the protocol to a device: MIDI in becomes legends on
// the screens, encoder turns become relative CCs out, and video packets (from
// the WebSocket, or SysEx chunks on the MIDI port) become pictures, each
// answered with a FRAME ACK.
package daemon

import (
	"context"
	"errors"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"patchtogether.live/maschine-plus/internal/device"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
	"patchtogether.live/maschine-plus/internal/surface"
)

// Options configures a Daemon.
type Options struct {
	Panel   device.Panel
	Display device.Display
	MIDI    device.MIDIPort
	Log     *log.Logger
	// Hint is shown on the right screen until the app says HELLO.
	Hint string
	// MaxFPS caps redraws per screen. 0 means 60.
	MaxFPS int
}

// ScreenStats counts what happened on one screen.
type ScreenStats struct {
	FramesReceived int64 `json:"framesReceived"`
	// FramesReplaced counts frames a newer one overtook, before decoding or
	// before reaching the panel: one frame in flight per screen, drop, never
	// queue.
	FramesReplaced int64 `json:"framesReplaced"`
	FramesDecoded  int64 `json:"framesDecoded"`
	DecodeErrors   int64 `json:"decodeErrors"`
	FramesRejected int64 `json:"framesRejected"`
	// ChunkedDropped counts SysEx-chunked frames given up incomplete.
	ChunkedDropped int64 `json:"chunkedDropped"`
	Presents       int64 `json:"presents"`
	AcksShown      int64 `json:"acksShown"`
	AcksDropped    int64 `json:"acksDropped"`
}

// Stats is a snapshot of the counters.
type Stats struct {
	SysexIn      int64          `json:"sysexIn"`
	SysexUnknown int64          `json:"sysexUnknown"`
	CCsOut       int64          `json:"ccsOut"`
	Screens      [2]ScreenStats `json:"screens"`
}

type screenStats struct {
	received, replaced, decoded, decodeErrors, rejected, chunkedDropped atomic.Int64
	presents, acksShown, acksDropped                                    atomic.Int64
}

type pendingFrame struct {
	data []byte
	seq  int
}

type decodedFrame struct {
	c   *render.Canvas
	seq int
	// acked is set once the frame's FRAME ACK went out; drawing is set while
	// the renderer has it, so the decoder leaves its ack to the renderer.
	acked, drawing bool
}

type videoMailbox struct {
	mu      sync.Mutex
	pending *pendingFrame // newest undecoded frame
	frame   *decodedFrame // newest decoded frame
	wake    chan struct{}
}

// Daemon is one running session with one device.
type Daemon struct {
	o     Options
	state surface.State
	log   *log.Logger

	writeMu                       sync.Mutex
	sysexIn, sysexUnknown, ccsOut atomic.Int64

	chunksMu sync.Mutex
	chunks   protocol.ChunkAssembler

	dirty  [protocol.Screens]chan struct{}
	video  [protocol.Screens]*videoMailbox
	sstats [protocol.Screens]screenStats
}

// New builds a daemon. Call Run to start it.
func New(o Options) *Daemon {
	if o.MaxFPS <= 0 {
		o.MaxFPS = 60
	}
	if o.Log == nil {
		o.Log = log.Default()
	}
	d := &Daemon{o: o, log: o.Log}
	d.chunks.OnPacket = d.handleChunkedPacket
	d.chunks.OnAbandon = func(screen, seq int) {
		d.sstats[screen].chunkedDropped.Add(1)
		d.ack(screen, seq, protocol.AckDropped)
	}
	for i := range d.dirty {
		d.dirty[i] = make(chan struct{}, 1)
		d.video[i] = &videoMailbox{wake: make(chan struct{}, 1)}
		d.markDirty(i)
	}
	return d
}

// Run starts every loop and blocks until ctx ends or a device fails.
func (d *Daemon) Run(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	errs := make(chan error, 2+2*protocol.Screens)
	var wg sync.WaitGroup
	start := func(f func(context.Context) error) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := f(ctx); err != nil && !errors.Is(err, context.Canceled) {
				errs <- err
				cancel()
			}
		}()
	}
	start(d.runMIDI)
	start(d.runPanel)
	for s := 0; s < protocol.Screens; s++ {
		s := s
		start(func(ctx context.Context) error { return d.runDecoder(ctx, s) })
		start(func(ctx context.Context) error { return d.runRenderer(ctx, s) })
	}
	wg.Wait()
	select {
	case err := <-errs:
		return err
	default:
		return nil
	}
}

// State is a copy of what the app has told the device.
func (d *Daemon) State() surface.Snapshot { return d.state.Snapshot() }

// Stats is a copy of the counters.
func (d *Daemon) Stats() Stats {
	st := Stats{SysexIn: d.sysexIn.Load(), SysexUnknown: d.sysexUnknown.Load(), CCsOut: d.ccsOut.Load()}
	for i := range d.sstats {
		s := &d.sstats[i]
		st.Screens[i] = ScreenStats{
			FramesReceived: s.received.Load(),
			FramesReplaced: s.replaced.Load(),
			FramesDecoded:  s.decoded.Load(),
			DecodeErrors:   s.decodeErrors.Load(),
			FramesRejected: s.rejected.Load(),
			ChunkedDropped: s.chunkedDropped.Load(),
			Presents:       s.presents.Load(),
			AcksShown:      s.acksShown.Load(),
			AcksDropped:    s.acksDropped.Load(),
		}
	}
	return st
}

func (d *Daemon) markDirty(screen int) {
	select {
	case d.dirty[screen] <- struct{}{}:
	default:
	}
}

func (d *Daemon) write(b []byte) error {
	d.writeMu.Lock()
	defer d.writeMu.Unlock()
	return d.o.MIDI.Write(b)
}

func (d *Daemon) ack(screen, seq, result int) {
	if err := d.write(protocol.FrameAck(screen, seq, result)); err != nil {
		d.log.Printf("midi: frame ack: %v", err)
		return
	}
	if result == protocol.AckShown {
		d.sstats[screen].acksShown.Add(1)
	} else {
		d.sstats[screen].acksDropped.Add(1)
	}
}

// ── control plane ───────────────────────────────────────────────────────────

func (d *Daemon) runMIDI(ctx context.Context) error {
	stream := protocol.MIDIStream{OnSysex: d.HandleSysex}
	return d.o.MIDI.Run(ctx, func(b []byte) { _, _ = stream.Write(b) })
}

// HandleSysex applies one complete SysEx from the app.
func (d *Daemon) HandleSysex(msg []byte) {
	m, ok := protocol.DecodeSysex(msg)
	if !ok {
		d.sysexUnknown.Add(1)
		return
	}
	d.sysexIn.Add(1)
	switch m.Kind {
	case protocol.KindHello:
		if err := d.write(protocol.HelloReply()); err != nil {
			d.log.Printf("midi: hello reply: %v", err)
		}
	case protocol.KindVideoChunk:
		d.chunksMu.Lock()
		d.chunks.Add(m)
		d.chunksMu.Unlock()
		return
	}
	changed := d.state.Apply(m)
	for s := 0; s < protocol.Screens; s++ {
		if changed.Has(s) {
			d.markDirty(s)
		}
	}
}

func (d *Daemon) runPanel(ctx context.Context) error {
	return d.o.Panel.Run(ctx, d.HandleTurn)
}

// HandleTurn sends one encoder movement to the app.
func (d *Daemon) HandleTurn(t device.Turn) {
	for _, cc := range protocol.EncoderCCs(t.Slot, t.Detents) {
		if err := d.write(cc); err != nil {
			d.log.Printf("midi: encoder %d: %v", t.Slot, err)
			return
		}
		d.ccsOut.Add(1)
	}
}

// ── video plane ─────────────────────────────────────────────────────────────

// handleChunkedPacket takes a PTMF packet rebuilt from SysEx chunks.
func (d *Daemon) handleChunkedPacket(screen, seq int, packet []byte) {
	h, ok := protocol.ParseFrameHeader(packet)
	if !ok || len(packet) != protocol.FrameHeaderBytes+h.Length || h.Screen != screen || h.Seq != seq {
		d.sstats[screen].rejected.Add(1)
		d.ack(screen, seq, protocol.AckDropped)
		return
	}
	d.HandleFrame(h, packet[protocol.FrameHeaderBytes:])
}

// HandleFrame takes one PTMF packet for decoding. It never blocks: a newer
// frame replaces an undecoded older one, which is acked as dropped. The
// payload is copied.
func (d *Daemon) HandleFrame(h protocol.FrameHeader, payload []byte) {
	if h.Screen < 0 || h.Screen >= protocol.Screens {
		return // no screen to name in an ack
	}
	st := &d.sstats[h.Screen]
	if h.Format != protocol.FormatJpeg || h.Width <= 0 || h.Height <= 0 ||
		h.Width > render.MaxFrameSide || h.Height > render.MaxFrameSide {
		st.rejected.Add(1)
		d.ack(h.Screen, h.Seq, protocol.AckDropped)
		return
	}
	st.received.Add(1)
	mb := d.video[h.Screen]
	mb.mu.Lock()
	old := mb.pending
	mb.pending = &pendingFrame{data: append([]byte(nil), payload...), seq: h.Seq}
	mb.mu.Unlock()
	if old != nil {
		st.replaced.Add(1)
		d.ack(h.Screen, old.seq, protocol.AckDropped)
	}
	select {
	case mb.wake <- struct{}{}:
	default:
	}
}

func (d *Daemon) runDecoder(ctx context.Context, screen int) error {
	mb := d.video[screen]
	st := &d.sstats[screen]
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-mb.wake:
		}
		mb.mu.Lock()
		p := mb.pending
		mb.pending = nil
		mb.mu.Unlock()
		if p == nil {
			continue
		}
		c := render.NewCanvas()
		if err := render.DecodeJPEG(p.data, c); err != nil {
			st.decodeErrors.Add(1)
			d.ack(screen, p.seq, protocol.AckDropped)
			continue
		}
		st.decoded.Add(1)
		f := &decodedFrame{c: c, seq: p.seq}
		mb.mu.Lock()
		prev := mb.frame
		mb.frame = f
		dropPrev := prev != nil && !prev.acked && !prev.drawing
		if dropPrev {
			prev.acked = true
		}
		mb.mu.Unlock()
		if dropPrev {
			st.replaced.Add(1)
			d.ack(screen, prev.seq, protocol.AckDropped)
		}
		d.markDirty(screen)
	}
}

func (d *Daemon) runRenderer(ctx context.Context, screen int) error {
	minGap := time.Second / time.Duration(d.o.MaxFPS)
	canvas := render.NewCanvas()
	var last time.Time
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-d.dirty[screen]:
		}
		// Pace redraws: a burst of legend updates or frames collapses into
		// one picture per minGap, never a queue.
		if wait := minGap - time.Since(last); wait > 0 && !last.IsZero() {
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				return nil
			case <-t.C:
			}
		}
		snap := d.state.Snapshot()
		showsVideo := snap.Connected && snap.Screens[screen].Mode == protocol.ModeVideo
		mb := d.video[screen]
		mb.mu.Lock()
		f := mb.frame
		var newFrame bool
		if f != nil && !f.acked {
			newFrame = true
			f.drawing = true
		}
		mb.mu.Unlock()

		var video *render.Canvas
		if f != nil {
			video = f.c
		}
		render.Draw(canvas, render.View{Screen: screen, State: snap, Video: video, Hint: d.o.Hint})
		err := d.o.Display.Present(screen, canvas)
		if newFrame {
			mb.mu.Lock()
			f.drawing, f.acked = false, true
			mb.mu.Unlock()
			// Shown only if the screen was in video mode and the panel took it.
			result := protocol.AckDropped
			if showsVideo && err == nil {
				result = protocol.AckShown
			}
			d.ack(screen, f.seq, result)
		}
		if err != nil {
			return err
		}
		d.sstats[screen].presents.Add(1)
		last = time.Now()
	}
}
