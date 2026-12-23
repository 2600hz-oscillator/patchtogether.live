package hw

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// HIDInterface is what the panel's USB descriptors say about its HID
// interface.
type HIDInterface struct {
	Number int
	In     byte // interrupt IN endpoint address (bit 7 set)
	Out    byte // interrupt OUT endpoint address
	InMax  int  // wMaxPacketSize of In
}

// FindHIDInterface walks raw USB descriptors (what reading a usbfs device file
// returns: the device descriptor, then the configuration with its interfaces
// and endpoints) and returns the first HID interface with an interrupt IN
// endpoint.
func FindHIDInterface(desc []byte) (HIDInterface, error) {
	var cur *HIDInterface
	var found []HIDInterface
	for i := 0; i+2 <= len(desc); {
		n, typ := int(desc[i]), desc[i+1]
		if n < 2 || i+n > len(desc) {
			break
		}
		d := desc[i : i+n]
		switch typ {
		case 4: // interface
			if cur != nil {
				found = append(found, *cur)
				cur = nil
			}
			if n >= 9 && d[5] == 3 && d[3] == 0 { // class HID, alternate setting 0
				cur = &HIDInterface{Number: int(d[2])}
			}
		case 5: // endpoint
			if cur != nil && n >= 7 && d[3]&0x03 == 0x03 { // interrupt
				if d[2]&0x80 != 0 && cur.In == 0 {
					cur.In = d[2]
					cur.InMax = int(d[4]) | int(d[5])<<8
				} else if d[2]&0x80 == 0 && cur.Out == 0 {
					cur.Out = d[2]
				}
			}
		}
		i += n
	}
	if cur != nil {
		found = append(found, *cur)
	}
	for _, h := range found {
		if h.In != 0 {
			return h, nil
		}
	}
	return HIDInterface{}, errors.New("no HID interface with an interrupt IN endpoint in the descriptors")
}

// FindUSBDevice looks under a sysfs root (normally /sys/bus/usb/devices) for
// vendor:product and returns its usbfs path, /dev/bus/usb/BBB/DDD.
func FindUSBDevice(sysRoot string, vendor, product int) (string, error) {
	entries, err := os.ReadDir(sysRoot)
	if err != nil {
		return "", err
	}
	read := func(dir, name string) string {
		b, _ := os.ReadFile(filepath.Join(sysRoot, dir, name))
		return strings.TrimSpace(string(b))
	}
	want := [2]string{fmt.Sprintf("%04x", vendor), fmt.Sprintf("%04x", product)}
	for _, e := range entries {
		if read(e.Name(), "idVendor") != want[0] || read(e.Name(), "idProduct") != want[1] {
			continue
		}
		bus, err1 := strconv.Atoi(read(e.Name(), "busnum"))
		dev, err2 := strconv.Atoi(read(e.Name(), "devnum"))
		if err1 != nil || err2 != nil {
			continue
		}
		return fmt.Sprintf("/dev/bus/usb/%03d/%03d", bus, dev), nil
	}
	return "", fmt.Errorf("USB device %s:%s not found", want[0], want[1])
}

// Framebuffer is one framebuffer device the display driver created.
type Framebuffer struct {
	Dev    string // /dev/fbN
	Name   string // ni_mh1071_dsp_l, ni_mh1071_dsp_r or ni_mh1071_displ
	Stride int    // bytes per line
}

// The names NI's driver gives its framebuffers (/sys/class/graphics/fb*/name).
const (
	fbLeft   = "ni_mh1071_dsp_l" // dual layout, left display, 480x272
	fbRight  = "ni_mh1071_dsp_r" // dual layout, right display, 480x272
	fbSingle = "ni_mh1071_displ" // single layout, both displays, 960x272
)

// FindFramebuffers finds the driver's framebuffers by name under a sysfs root
// (normally /sys/class/graphics), so other framebuffers never matter. It
// returns one per screen: two in the dual layout, or the single one twice.
func FindFramebuffers(sysRoot string) ([2]Framebuffer, bool, error) {
	var out [2]Framebuffer
	entries, err := os.ReadDir(sysRoot)
	if err != nil {
		return out, false, err
	}
	byName := map[string]Framebuffer{}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), "fb") {
			continue
		}
		dir := filepath.Join(sysRoot, e.Name())
		name, _ := os.ReadFile(filepath.Join(dir, "name"))
		stride, _ := os.ReadFile(filepath.Join(dir, "stride"))
		s, _ := strconv.Atoi(strings.TrimSpace(string(stride)))
		byName[strings.TrimSpace(string(name))] = Framebuffer{Dev: "/dev/" + e.Name(), Name: strings.TrimSpace(string(name)), Stride: s}
	}
	if l, ok := byName[fbLeft]; ok {
		if r, ok := byName[fbRight]; ok {
			return [2]Framebuffer{l, r}, false, nil
		}
	}
	if s, ok := byName[fbSingle]; ok {
		return [2]Framebuffer{s, s}, true, nil
	}
	return out, false, errors.New("no framebuffers of the ni_mh1071_display driver: on the developer image it loads at boot; on the release image run 'ni-mh1071-display on dual' first")
}

var cardLine = regexp.MustCompile(`^\s*(\d+)\s+\[`)

// errNoGadgetMIDI is what auto-detection says when no card is the gadget.
var errNoGadgetMIDI = errors.New("no USB MIDI gadget among the sound cards: run 'ni-system-tools-cli otg set ethernet midi' and connect the USB cable, or pass --midi")

// gadgetDevice matches the last element of a sound card's resolved sysfs
// device path when the card belongs to a USB gadget: the UDC's gadget device is
// named "gadget" (or "gadget.N" on newer kernels).
var gadgetDevice = regexp.MustCompile(`^gadget(\.[0-9]+)?$`)

// FindGadgetMIDIByDevice returns the raw MIDI device of the USB MIDI gadget,
// /dev/snd/midiCnD0, given each sound card's resolved sysfs device path
// (/sys/class/sound/cardN/device with its links followed). It goes by where the
// card sits, not by its name: on the Maschine+ (system 2.4.0, 2026-12-22) the
// gadget card is "MAS: USB MASCHINE+ - USB MAS+" at
// /sys/devices/pci0000:00/0000:00:15.1/dwc3.1.auto/gadget, while the panel's own
// audio interface sits on the host bus at .../usb1/1-2/1-2:1.0. The lowest
// gadget card wins.
func FindGadgetMIDIByDevice(devices map[int]string) (string, error) {
	best := -1
	for card, dev := range devices {
		if gadgetDevice.MatchString(filepath.Base(dev)) && (best < 0 || card < best) {
			best = card
		}
	}
	if best < 0 {
		return "", errNoGadgetMIDI
	}
	return fmt.Sprintf("/dev/snd/midiC%dD0", best), nil
}

// FindGadgetMIDI reads /proc/asound/cards text and returns the raw MIDI
// device of a USB MIDI gadget that keeps the kernel's own name (f_midi),
// /dev/snd/midiCnD0. It is the fallback when sysfs cannot be read: NI renames
// the card, so on the Maschine+ FindGadgetMIDIByDevice is what finds it.
// The panel's own audio interface (card "Plus") is never chosen.
func FindGadgetMIDI(cards string) (string, error) {
	sc := bufio.NewScanner(strings.NewReader(cards))
	card := -1
	for sc.Scan() {
		line := sc.Text()
		if m := cardLine.FindStringSubmatch(line); m != nil {
			card, _ = strconv.Atoi(m[1])
		}
		l := strings.ToLower(line)
		if card >= 0 && (strings.Contains(l, "f_midi") || strings.Contains(l, "midi gadget")) {
			return fmt.Sprintf("/dev/snd/midiC%dD0", card), nil
		}
	}
	return "", errNoGadgetMIDI
}
