//go:build linux

package hw

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"patchtogether.live/maschine-plus/internal/device"
	"patchtogether.live/maschine-plus/internal/protocol"
	"patchtogether.live/maschine-plus/internal/render"
)

// ── usbfs ───────────────────────────────────────────────────────────────────
//
// The ioctls are from linux/usbdevice_fs.h, computed for x86-64 (the Maschine+
// is an Atom E3940).

const (
	usbdevfsBulk             = 0xc0185502 // _IOWR('U', 2, struct usbdevfs_bulktransfer)
	usbdevfsReleaseInterface = 0x80045510 // _IOR('U', 16, unsigned int)
	usbdevfsDisconnectClaim  = 0x8108551b // _IOR('U', 27, struct usbdevfs_disconnect_claim)
	disconnectExceptDriver   = 0x02       // USBDEVFS_DISCONNECT_CLAIM_EXCEPT_DRIVER
)

type bulkTransfer struct {
	ep, len, timeout uint32
	_                uint32
	data             uintptr
}

type disconnectClaim struct {
	iface, flags uint32
	driver       [256]byte
}

func ioctl(fd uintptr, req uintptr, arg unsafe.Pointer) (int, error) {
	r, _, e := syscall.Syscall(syscall.SYS_IOCTL, fd, req, uintptr(arg))
	if e != 0 {
		return int(r), e
	}
	return int(r), nil
}

// Panel reads the panel's controls and pads from its HID interface and sets
// its LEDs.
type Panel struct {
	f       *os.File
	hid     HIDInterface
	track   KnobTracker
	nav     NavTracker
	buttons ButtonTracker
	pads    PadTracker
	log     *log.Logger
	// logPads logs every raw pad event (PT_MASCHINE_LOG_PADS set): how the
	// pad thresholds and the velocity curve are tuned against the real pads.
	logPads bool
	wmu     sync.Mutex
	// The LED reports last sent, report id first; nil until the first send.
	sentLEDs [2][]byte
	// Transfer buffers live on the heap for the life of the Panel: the
	// kernel gets their address inside a struct, as a uintptr, so they must
	// never be on a goroutine stack that could move.
	rbuf, wbuf []byte
}

// OpenPanel finds the panel, claims its HID interface and puts it in
// standalone mode. It fails with a plain message if another program (NI's
// demo, or Maschine) holds the interface: stop that program, never take it over.
func OpenPanel(countsPerDetent int, lg *log.Logger) (*Panel, error) {
	path, err := FindUSBDevice("/sys/bus/usb/devices", PanelVendor, PanelProduct)
	if err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, fmt.Errorf("open the panel %s: %w", path, err)
	}
	desc := make([]byte, 4096)
	n, err := f.Read(desc)
	if err != nil {
		f.Close()
		return nil, fmt.Errorf("read the panel's descriptors: %w", err)
	}
	hid, err := FindHIDInterface(desc[:n])
	if err != nil {
		f.Close()
		return nil, err
	}
	claim := disconnectClaim{iface: uint32(hid.Number), flags: disconnectExceptDriver}
	copy(claim.driver[:], "usbfs")
	if _, err := ioctl(f.Fd(), usbdevfsDisconnectClaim, unsafe.Pointer(&claim)); err != nil {
		f.Close()
		if errors.Is(err, syscall.EBUSY) {
			return nil, errors.New("another program holds the panel: on the developer image run 'systemctl stop ni-maschine-plus-demo'; on the release image run 'ni-mh1071-display on dual' (it stops Maschine)")
		}
		return nil, fmt.Errorf("claim the panel's HID interface %d: %w", hid.Number, err)
	}
	size := hid.InMax
	if size < 64 {
		size = 64
	}
	p := &Panel{f: f, hid: hid, track: KnobTracker{CountsPerDetent: countsPerDetent}, log: lg,
		logPads: os.Getenv("PT_MASCHINE_LOG_PADS") != "",
		rbuf:    make([]byte, size), wbuf: make([]byte, 64)}
	if hid.Out != 0 {
		if err := p.write(StandaloneCommand, 1000); err != nil {
			lg.Printf("panel: standalone command: %v", err)
		}
	}
	lg.Printf("panel: %s interface %d, IN %#02x, OUT %#02x", path, hid.Number, hid.In, hid.Out)
	return p, nil
}

// write sends one output report on the interrupt OUT endpoint.
func (p *Panel) write(report []byte, timeoutMs uint32) error {
	p.wmu.Lock()
	defer p.wmu.Unlock()
	if len(report) > len(p.wbuf) {
		return errors.New("report too long")
	}
	n := copy(p.wbuf, report)
	bt := bulkTransfer{ep: uint32(p.hid.Out), len: uint32(n), timeout: timeoutMs, data: uintptr(unsafe.Pointer(&p.wbuf[0]))}
	_, err := ioctl(p.f.Fd(), usbdevfsBulk, unsafe.Pointer(&bt))
	runtime.KeepAlive(p.wbuf)
	return err
}

// read waits for one input report on the interrupt IN endpoint.
func (p *Panel) read(timeoutMs uint32) ([]byte, error) {
	bt := bulkTransfer{ep: uint32(p.hid.In), len: uint32(len(p.rbuf)), timeout: timeoutMs, data: uintptr(unsafe.Pointer(&p.rbuf[0]))}
	n, err := ioctl(p.f.Fd(), usbdevfsBulk, unsafe.Pointer(&bt))
	runtime.KeepAlive(p.rbuf)
	if err != nil {
		return nil, err
	}
	return p.rbuf[:n], nil
}

// Run implements device.Panel.
func (p *Panel) Run(ctx context.Context, input func(device.Input)) error {
	start := time.Now()
	for ctx.Err() == nil {
		report, err := p.read(250)
		if err != nil {
			if errors.Is(err, syscall.ETIMEDOUT) || errors.Is(err, syscall.EINTR) {
				continue
			}
			return fmt.Errorf("panel: read: %w", err)
		}
		if events, ok := ParsePadEvents(report); ok {
			for _, e := range events {
				if p.logPads {
					p.log.Printf("pad %d kind %d value %d t %dus", e.Pad, e.Kind, e.Value, time.Since(start).Microseconds())
				}
				if c, ok := p.pads.Update(e); ok {
					input(device.Input{Kind: device.InputPad, Index: c.Pad, Down: c.Down, Velocity: c.Velocity})
				}
			}
			continue
		}
		if b, ok := ParseButtons(report); ok {
			for _, c := range p.buttons.Update(b) {
				input(device.Input{Kind: device.InputButton, Index: c.Button, Down: c.Down})
			}
		}
		if pos, ok := ParseNav(report); ok {
			if d := p.nav.Update(pos); d != 0 {
				input(device.Input{Kind: device.InputNav, Detents: d})
			}
		}
		knobs, ok := ParseKnobs(report)
		if !ok {
			continue
		}
		moved, err := p.track.Update(knobs)
		if err != nil {
			continue
		}
		for slot, d := range moved {
			if d != 0 {
				input(device.Input{Kind: device.InputKnob, Index: slot, Detents: d})
			}
		}
	}
	return nil
}

// SetLEDs implements device.Panel. It sends only the LED reports that
// changed since the last call.
func (p *Panel) SetLEDs(leds [protocol.LEDCount]byte) error {
	if p.hid.Out == 0 {
		return errors.New("the panel has no output endpoint")
	}
	r1, r2 := LEDReports(leds)
	for i, r := range [2][]byte{r1, r2} {
		if p.sentLEDs[i] != nil && bytes.Equal(p.sentLEDs[i], r) {
			continue
		}
		if err := p.write(r, 1000); err != nil {
			return fmt.Errorf("panel: LEDs: %w", err)
		}
		p.sentLEDs[i] = r
	}
	return nil
}

// Close implements device.Panel. It turns every LED off first.
func (p *Panel) Close() error {
	if p.hid.Out != 0 {
		var off [protocol.LEDCount]byte
		p.sentLEDs = [2][]byte{}
		_ = p.SetLEDs(off)
	}
	iface := uint32(p.hid.Number)
	_, _ = ioctl(p.f.Fd(), usbdevfsReleaseInterface, unsafe.Pointer(&iface))
	return p.f.Close()
}

// ── framebuffers ────────────────────────────────────────────────────────────

// Display draws on the driver's framebuffers, in either layout.
type Display struct {
	fbs    [2]Framebuffer
	files  [2]*os.File
	single bool
	bufs   [2][]byte
}

// OpenDisplay finds and opens the framebuffers.
func OpenDisplay() (*Display, error) {
	fbs, single, err := FindFramebuffers("/sys/class/graphics")
	if err != nil {
		return nil, err
	}
	d := &Display{fbs: fbs, single: single}
	for i, fb := range fbs {
		if i == 1 && single {
			d.files[1] = d.files[0]
			break
		}
		f, err := os.OpenFile(fb.Dev, os.O_RDWR, 0)
		if err != nil {
			d.Close()
			return nil, fmt.Errorf("open %s: %w", fb.Dev, err)
		}
		d.files[i] = f
	}
	for i := range d.bufs {
		d.bufs[i] = make([]byte, render.Width*4*render.Height)
	}
	return d, nil
}

// Present implements device.Display.
func (d *Display) Present(screen int, c *render.Canvas) error {
	if screen < 0 || screen > 1 {
		return errors.New("no such screen")
	}
	buf := d.bufs[screen]
	c.PutXRGB(buf, render.Width*4)
	fb := d.fbs[screen]
	f := d.files[screen]
	row := render.Width * 4
	if !d.single && fb.Stride == row {
		_, err := f.WriteAt(buf, 0)
		return err
	}
	xoff := 0
	if d.single {
		xoff = screen * row
	}
	stride := fb.Stride
	if stride <= 0 {
		stride = row
	}
	for y := 0; y < render.Height; y++ {
		if _, err := f.WriteAt(buf[y*row:(y+1)*row], int64(y*stride+xoff)); err != nil {
			return err
		}
	}
	return nil
}

// Close implements device.Display.
func (d *Display) Close() error {
	for i, f := range d.files {
		if f != nil && !(i == 1 && d.single) {
			_ = f.Close()
		}
	}
	return nil
}

// DetachConsole unbinds the kernel's text console from the framebuffers, as
// NI's examples do, so it does not draw over the daemon.
func DetachConsole() error {
	paths, _ := filepath.Glob("/sys/class/vtconsole/vtcon*")
	for _, p := range paths {
		name, _ := os.ReadFile(filepath.Join(p, "name"))
		if strings.Contains(string(name), "frame buffer") {
			if err := os.WriteFile(filepath.Join(p, "bind"), []byte("0"), 0); err != nil {
				return fmt.Errorf("detach %s: %w", p, err)
			}
		}
	}
	return nil
}

// ── raw MIDI of the USB MIDI gadget ─────────────────────────────────────────

// MIDI is the gadget's raw MIDI device.
//
// The gadget can go away and come back while the daemon runs: on 2026-12-23 it
// vanished for a moment (the read failed with "no such device") and the
// device node was made again a second later, and the daemon, which used to
// exit on any read error, was gone. Run now waits for the device to come back
// and carries on, so the app's next HELLO is answered.
type MIDI struct {
	f    *os.File
	wmu  sync.Mutex
	path string // as asked for: a path, or "auto"
	// Log, when set, is told when the device goes away and comes back.
	Log *log.Logger
}

// midiReopenEvery is how often Run looks for the device again once it is gone.
const midiReopenEvery = 500 * time.Millisecond

// OpenMIDI opens path, or finds the gadget's device when path is "auto".
func OpenMIDI(path string) (*MIDI, error) {
	f, err := openMIDIFile(path)
	if err != nil {
		return nil, err
	}
	return &MIDI{f: f, path: path}, nil
}

func openMIDIFile(path string) (*os.File, error) {
	if path == "" || path == "auto" {
		var err error
		if path, err = findGadgetMIDI(); err != nil {
			return nil, err
		}
	}
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	return f, nil
}

// findGadgetMIDI looks for the gadget's card by where it sits in sysfs, then
// by the kernel's own card name.
func findGadgetMIDI() (string, error) {
	links, _ := filepath.Glob("/sys/class/sound/card[0-9]*/device")
	devices := map[int]string{}
	for _, l := range links {
		var n int
		if _, err := fmt.Sscanf(filepath.Base(filepath.Dir(l)), "card%d", &n); err != nil {
			continue
		}
		if dev, err := filepath.EvalSymlinks(l); err == nil {
			devices[n] = dev
		}
	}
	if path, err := FindGadgetMIDIByDevice(devices); err == nil {
		return path, nil
	}
	cards, err := os.ReadFile("/proc/asound/cards")
	if err != nil {
		return "", err
	}
	return FindGadgetMIDI(string(cards))
}

// Name is the device path.
func (m *MIDI) Name() string {
	m.wmu.Lock()
	defer m.wmu.Unlock()
	return m.f.Name()
}

func (m *MIDI) file() *os.File {
	m.wmu.Lock()
	defer m.wmu.Unlock()
	return m.f
}

func (m *MIDI) logf(format string, args ...any) {
	if m.Log != nil {
		m.Log.Printf(format, args...)
	}
}

// Run implements device.MIDIPort. A failed read closes the device and waits
// for it to come back (see MIDI); only the end of ctx stops it.
func (m *MIDI) Run(ctx context.Context, onOpen func(), onBytes func([]byte)) error {
	go func() {
		<-ctx.Done()
		_ = m.file().Close() // unblocks the read
	}()
	onOpen()
	buf := make([]byte, 4096)
	for {
		f := m.file()
		n, err := f.Read(buf)
		if n > 0 {
			onBytes(buf[:n])
		}
		if err == nil {
			continue
		}
		if ctx.Err() != nil {
			return nil
		}
		m.logf("midi: read: %v; waiting for the USB MIDI device to come back", err)
		_ = f.Close()
		nf, ok := m.reopen(ctx)
		if !ok {
			return nil
		}
		m.wmu.Lock()
		m.f = nf
		m.wmu.Unlock()
		if ctx.Err() != nil { // ctx ended while swapping: the closer saw the old file
			_ = nf.Close()
			return nil
		}
		m.logf("midi: back on %s", nf.Name())
		onOpen()
	}
}

// reopen polls for the device until it opens or ctx ends.
func (m *MIDI) reopen(ctx context.Context) (*os.File, bool) {
	t := time.NewTicker(midiReopenEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil, false
		case <-t.C:
			if f, err := openMIDIFile(m.path); err == nil {
				return f, true
			}
		}
	}
}

// Write implements device.MIDIPort. While the device is gone it fails, and the
// caller logs that.
func (m *MIDI) Write(b []byte) error {
	m.wmu.Lock()
	defer m.wmu.Unlock()
	_, err := m.f.Write(b)
	return err
}

// Close implements device.MIDIPort.
func (m *MIDI) Close() error { return m.file().Close() }
