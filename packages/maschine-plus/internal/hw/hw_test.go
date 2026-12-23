package hw

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func report(knobs [8]int) []byte {
	r := make([]byte, 42) // id + 41 bytes
	r[0] = 0x01
	for i, v := range knobs {
		binary.LittleEndian.PutUint16(r[1+11+2*i:], uint16(v))
	}
	return r
}

func TestParseKnobsReadsBytes11To26AfterTheID(t *testing.T) {
	want := [8]int{0, 1, 2, 499, 500, 998, 999, 123}
	got, ok := ParseKnobs(report(want))
	if !ok || got != want {
		t.Fatalf("got %v %v", got, ok)
	}
	r := report(want)
	r[0] = 0x02
	if _, ok := ParseKnobs(r); ok {
		t.Fatal("a pad report was read as knobs")
	}
	if _, ok := ParseKnobs(report(want)[:20]); ok {
		t.Fatal("a short report was read as knobs")
	}
}

func TestKnobTrackerWrapsAndCarriesRemainders(t *testing.T) {
	tr := KnobTracker{CountsPerDetent: 10}
	if d, _ := tr.Update([8]int{995, 5, 0, 0, 0, 0, 0, 500}); d != [8]int{} {
		t.Fatalf("the first report must only set the baseline: %v", d)
	}
	// knob 0 crosses 999 -> 4 (+9), knob 1 crosses 0 -> 994 (-11), knob 7 +25
	d, err := tr.Update([8]int{4, 994, 0, 0, 0, 0, 0, 525})
	if err != nil {
		t.Fatal(err)
	}
	if d[0] != 0 || d[1] != -1 || d[7] != 2 {
		t.Fatalf("detents %v", d)
	}
	// the carried remainders: knob 0 has +9, one more count makes a detent;
	// knob 1 has -1 left, knob 7 has +5 left
	d, _ = tr.Update([8]int{5, 985, 0, 0, 0, 0, 0, 530})
	if d[0] != 1 || d[1] != -1 || d[7] != 1 {
		t.Fatalf("detents %v", d)
	}
	if _, err := tr.Update([8]int{1000}); err == nil {
		t.Fatal("a counter of 1000 must be refused")
	}
}

func TestFindHIDInterfaceInDescriptors(t *testing.T) {
	dev := []byte{18, 1, 0, 2, 0, 0, 0, 64, 0xcc, 0x17, 0x20, 0x18, 0, 1, 1, 2, 3, 1}
	cfg := []byte{9, 2, 0, 0, 3, 1, 0, 0x80, 250}
	vendor := []byte{9, 4, 0, 0, 1, 0xff, 0xbd, 0, 0, 7, 5, 0x01, 0x02, 0x00, 0x02, 0} // the display interface, bulk OUT
	hid := []byte{9, 4, 1, 0, 2, 3, 0, 0, 0, 9, 0x21, 0x11, 0x01, 0, 1, 0x22, 0x40, 0x00,
		7, 5, 0x83, 0x03, 64, 0, 1, 7, 5, 0x04, 0x03, 64, 0, 1}
	audio := []byte{9, 4, 2, 0, 0, 1, 1, 0, 0}
	var all []byte
	for _, d := range [][]byte{dev, cfg, vendor, hid, audio} {
		all = append(all, d...)
	}
	h, err := FindHIDInterface(all)
	if err != nil {
		t.Fatal(err)
	}
	if h.Number != 1 || h.In != 0x83 || h.Out != 0x04 || h.InMax != 64 {
		t.Fatalf("%+v", h)
	}
	if _, err := FindHIDInterface(append(append(dev, cfg...), vendor...)); err == nil {
		t.Fatal("found a HID interface where there is none")
	}
	if _, err := FindHIDInterface([]byte{0, 0, 0}); err == nil {
		t.Fatal("garbage descriptors were accepted")
	}
}

func write(t *testing.T, path, s string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(s+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestFindUSBDevice(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "1-1", "idVendor"), "17cc")
	write(t, filepath.Join(root, "1-1", "idProduct"), "1700")
	write(t, filepath.Join(root, "1-4", "idVendor"), "17cc")
	write(t, filepath.Join(root, "1-4", "idProduct"), "1820")
	write(t, filepath.Join(root, "1-4", "busnum"), "1")
	write(t, filepath.Join(root, "1-4", "devnum"), "3")
	got, err := FindUSBDevice(root, PanelVendor, PanelProduct)
	if err != nil || got != "/dev/bus/usb/001/003" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := FindUSBDevice(root, 0x1234, 0x5678); err == nil {
		t.Fatal("found a device that is not there")
	}
}

func TestFindFramebuffersByNameInBothLayouts(t *testing.T) {
	dual := t.TempDir()
	write(t, filepath.Join(dual, "fb0", "name"), "efifb")
	write(t, filepath.Join(dual, "fb1", "name"), "ni_mh1071_dsp_l")
	write(t, filepath.Join(dual, "fb1", "stride"), "1920")
	write(t, filepath.Join(dual, "fb2", "name"), "ni_mh1071_dsp_r")
	write(t, filepath.Join(dual, "fb2", "stride"), "1920")
	fbs, single, err := FindFramebuffers(dual)
	if err != nil || single || fbs[0].Dev != "/dev/fb1" || fbs[1].Dev != "/dev/fb2" || fbs[0].Stride != 1920 {
		t.Fatalf("%+v %v %v", fbs, single, err)
	}
	one := t.TempDir()
	write(t, filepath.Join(one, "fb0", "name"), "ni_mh1071_displ")
	write(t, filepath.Join(one, "fb0", "stride"), "3840")
	fbs, single, err = FindFramebuffers(one)
	if err != nil || !single || fbs[0].Dev != "/dev/fb0" || fbs[1].Dev != "/dev/fb0" || fbs[1].Stride != 3840 {
		t.Fatalf("%+v %v %v", fbs, single, err)
	}
	if _, _, err := FindFramebuffers(t.TempDir()); err == nil {
		t.Fatal("found framebuffers where there are none")
	}
}

// The Maschine+'s real cards, read on the device (system 2.4.0, developer
// image, 2026-12-22, after 'ni-system-tools-cli otg set ethernet midi'). NI
// renames the gadget card, so its name says nothing about f_midi.
const realMaschineCards = ` 0 [Plus           ]: USB-Audio - Maschine Plus
                      Native Instruments Maschine Plus at usb-0000:00:15.0-2, high speed
 1 [MAS            ]: USB MASCHINE+ - USB MAS+
                      USB MASCHINE+
`

var realMaschineDevices = map[int]string{
	0: "/sys/devices/pci0000:00/0000:00:15.0/usb1/1-2/1-2:1.0",
	1: "/sys/devices/pci0000:00/0000:00:15.1/dwc3.1.auto/gadget",
}

func TestFindGadgetMIDIByDeviceOnTheRealMaschine(t *testing.T) {
	got, err := FindGadgetMIDIByDevice(realMaschineDevices)
	if err != nil || got != "/dev/snd/midiC1D0" {
		t.Fatalf("%q %v", got, err)
	}
	// The name-based fallback cannot see NI's renamed card: this is the
	// failure the device showed, and why the sysfs path comes first.
	if got, err := FindGadgetMIDI(realMaschineCards); err == nil {
		t.Fatalf("names alone found %q on the real cards", got)
	}
}

func TestFindGadgetMIDIByDeviceNeverPicksThePanelAudio(t *testing.T) {
	if got, err := FindGadgetMIDIByDevice(map[int]string{0: realMaschineDevices[0]}); err == nil {
		t.Fatalf("picked the panel's audio %q", got)
	}
	if _, err := FindGadgetMIDIByDevice(nil); err == nil {
		t.Fatal("picked a card from no cards")
	}
	// Newer kernels name the gadget device gadget.N; the lowest gadget card wins.
	got, err := FindGadgetMIDIByDevice(map[int]string{
		0: realMaschineDevices[0],
		3: "/sys/devices/platform/x.usb/gadget.1",
		2: "/sys/devices/platform/x.usb/gadget.0",
	})
	if err != nil || got != "/dev/snd/midiC2D0" {
		t.Fatalf("%q %v", got, err)
	}
	// A path that only passes through a "gadget" directory is not the gadget.
	if got, err := FindGadgetMIDIByDevice(map[int]string{4: "/sys/devices/gadgetry/usb2/2-1"}); err == nil {
		t.Fatalf("picked %q", got)
	}
}

func TestFindGadgetMIDINeverPicksThePanelAudio(t *testing.T) {
	cards := ` 0 [Plus           ]: USB-Audio - Maschine Plus
                      Native Instruments Maschine Plus at usb-0000:00:15.0-4, high speed
 1 [UMC            ]: f_midi - f_midi
                      MIDI Gadget
`
	got, err := FindGadgetMIDI(cards)
	if err != nil || got != "/dev/snd/midiC1D0" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := FindGadgetMIDI(cards[:strings.Index(cards, " 1 [")]); err == nil {
		t.Fatal("picked a card without a gadget")
	}
}
