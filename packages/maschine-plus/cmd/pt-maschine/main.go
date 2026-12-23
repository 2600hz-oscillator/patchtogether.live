// Command pt-maschine is the patchtogether.live daemon for the Maschine+.
//
// On the device (--backend device, the default on Linux) it owns the panel's
// encoders, both screens and the USB MIDI gadget, and serves the video socket
// on the USB Ethernet gadget's address. Anywhere else (--backend fake) it runs
// the same daemon against an in-memory device, a TCP stand-in for the MIDI
// port and a debug HTTP API, for tests and for looking at the screens.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"patchtogether.live/maschine-plus/internal/daemon"
	"patchtogether.live/maschine-plus/internal/device"
	"patchtogether.live/maschine-plus/internal/fake"
	"patchtogether.live/maschine-plus/internal/hw"
	"patchtogether.live/maschine-plus/internal/link"
)

type listFlag []string

func (l *listFlag) String() string     { return strings.Join(*l, ",") }
func (l *listFlag) Set(v string) error { *l = append(*l, v); return nil }

func main() {
	defaultBackend := "fake"
	defaultListen := fmt.Sprintf("127.0.0.1:%d", link.DefaultPort)
	if runtime.GOOS == "linux" {
		defaultBackend = "device"
		defaultListen = fmt.Sprintf("192.168.99.1:%d", link.DefaultPort)
	}
	backend := flag.String("backend", defaultBackend, "device (the Maschine+) or fake (any computer)")
	listen := flag.String("listen", defaultListen, "address of the video WebSocket (ws://<listen>/ptm); the device has no firewall, so keep it on the USB link")
	var origins listFlag
	flag.Var(&origins, "allow-origin", "another exact page origin that may open the video socket (repeatable)")
	midiPath := flag.String("midi", "auto", "device backend: the USB MIDI gadget's raw MIDI device, or auto")
	midiTCP := flag.String("midi-tcp", "127.0.0.1:7178", "fake backend: TCP address that stands in for the MIDI port (raw MIDI bytes)")
	counts := flag.Int("counts-per-detent", 10, "device backend: knob counter steps per detent (one detent moves a param 1%)")
	detach := flag.Bool("detach-console", true, "device backend: unbind the kernel text console from the screens")
	maxFPS := flag.Int("max-fps", 60, "most redraws per second per screen")
	flag.Parse()

	lg := log.New(os.Stderr, "pt-maschine: ", log.LstdFlags)
	if err := run(lg, *backend, *listen, origins, *midiPath, *midiTCP, *counts, *detach, *maxFPS); err != nil {
		lg.Printf("%v", err)
		os.Exit(1)
	}
}

func run(lg *log.Logger, backend, listen string, origins []string, midiPath, midiTCP string, counts int, detach bool, maxFPS int) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	ln, err := net.Listen("tcp", listen)
	if err != nil {
		return fmt.Errorf("video socket on %s: %w (on the device, run 'ni-system-tools-cli otg set ethernet midi' first)", listen, err)
	}
	wsURL := "ws://" + ln.Addr().String() + link.Path

	var (
		panel   device.Panel
		display device.Display
		midi    device.MIDIPort
		midiAt  string
		dbg     *fake.Debug
	)
	switch backend {
	case "device":
		if detach {
			if err := hw.DetachConsole(); err != nil {
				lg.Printf("console: %v", err)
			}
		}
		d, err := hw.OpenDisplay()
		if err != nil {
			return err
		}
		defer d.Close()
		p, err := hw.OpenPanel(counts, lg)
		if err != nil {
			return err
		}
		defer p.Close()
		m, err := hw.OpenMIDI(midiPath)
		if err != nil {
			return err
		}
		m.Log = lg
		defer m.Close()
		panel, display, midi, midiAt = p, d, m, m.Name()
	case "fake":
		p, d := fake.NewPanel(), fake.NewDisplay()
		m, err := fake.ListenTCPMIDI(midiTCP)
		if err != nil {
			return fmt.Errorf("fake MIDI on %s: %w", midiTCP, err)
		}
		defer m.Close()
		panel, display, midi, midiAt = p, d, m, "tcp://"+m.Addr()
		dbg = &fake.Debug{Panel: p, Display: d}
	default:
		return fmt.Errorf("unknown backend %q", backend)
	}

	dm := daemon.New(daemon.Options{Panel: panel, Display: display, MIDI: midi, Log: lg, Hint: wsURL, MaxFPS: maxFPS})
	ws := &link.Server{Origins: link.NewOriginPolicy(origins), OnFrame: dm.HandleFrame, Log: lg}
	mux := http.NewServeMux()
	mux.Handle(link.Path, ws)
	if dbg != nil {
		dbg.Daemon, dbg.Sockets = dm, ws.Connections
		mux.Handle("/debug/", dbg)
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		// Give the signals back: if a device read never returns, a second
		// Ctrl-C ends the process the default way.
		stop()
		_ = srv.Close()
	}()
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			lg.Printf("http: %v", err)
			stop()
		}
	}()

	// One machine-readable line on stdout says the daemon is up; the
	// round-trip harness waits for it instead of guessing a delay.
	fmt.Printf("pt-maschine ready backend=%s video=%s midi=%s\n", backend, wsURL, midiAt)
	err = dm.Run(ctx)
	if ctx.Err() != nil {
		return nil
	}
	return err
}
