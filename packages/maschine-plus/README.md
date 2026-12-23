# pt-maschine: the patchtogether.live daemon for the Maschine+

`pt-maschine` is a small program that runs on a Maschine+ that is
booted from a USB stick. It does four things:

- It reads the panel: the 8 knobs, every button, the 16 pads and the 4-D
  encoder, and sends each to the browser as MIDI.
- It lights the panel: the browser says what every button and pad light
  shows, and the daemon passes it on.
- It draws each screen: knob names, values and colours, a title in the lane's
  colour, a big message over the screen, or the video the browser sends.
- It answers each video frame with a FRAME ACK, so the browser never sends
  more than the device can show.

The daemon knows nothing about the rack. What each control does is decided
in the browser, by the modes in
[docs/maschine-modes.md](../../docs/maschine-modes.md). The wire protocol is
`packages/web/src/lib/control/maschine/maschine-protocol.ts`, described in
[docs/maschine-protocol.md](../../docs/maschine-protocol.md), and this daemon
follows it.

**What has run on the owner's Maschine+ (2026-12-22, protocol version 1):**
the stick boot, the USB link, the handshake, knob names on the screens, and
video on a screen, fast over the socket in Chrome and slow over MIDI in Edge.
**Not yet run on the device:** version 2 — the buttons, pads, the 4-D encoder,
the lights, screen colours, messages and the two new screen modes. Those ran
on a Mac against a fake device only (see "What is tested").

---

## Before you start: read this

**Unlocking the Maschine+ is permanent, and NI says it may void the warranty.**
The USB stick route only works on a device whose advanced features are
unlocked. NI's own words:

- the caution on the device: "Modifications you make to the system are not
  supported by inMusic may cause hardware, software or security issues and may
  void warranty."
- "Unlocking is permanent: the device keeps a record that it was unlocked, and
  it can then start from a USB drive. By itself it changes nothing else."

NI documents no way to lock the device again. Its Reflasher keeps the device
unlocked. Every other step below can be undone by unplugging the stick.

Source: NI, *Maschine Plus Lab*,
https://docs.native-instruments.com/online-guides/maschine-plus-manual/en/maschine-plus-lab

## What stays untouched

The stick route leaves the Maschine+'s internal storage alone. That covers
the Maschine software, your projects and your settings. In NI's words, the
developer image "boots from a USB drive and leaves the internal eMMC, with the
Maschine application and the user's data, untouched". Without the stick, the
device starts its usual system "as before". The only lasting change is the
unlock record from the step above.

`pt-maschine` never writes to the internal storage. It only uses the panel,
the two screens and the USB port to the computer.

---

## Owner steps

Every step is marked **PERMANENT** or *reversible*.

### 1. Update the Maschine+ to system 2.4.0 or later

**PERMANENT** (a normal NI system update). NI documents no way back to an
older version.

On the device, open Settings > SYSTEM to see the installed version. To update,
connect the device to the internet and follow the update notice, or install
the update from a computer through Native Access.

### 2. Unlock the advanced features

**PERMANENT. NI says it "may void warranty". There is no relock.**

On the device: press SETTINGS, open the SYSTEM tab, and press Button 2
(ADVANCED). Read the caution, then press UNLOCK.

### 3. Write NI's developer image to a USB stick

*Reversible for the Maschine+. **It erases everything on the stick.***

You need a USB stick of at least 16 GB. Download the developer image for
2.4.0 from the downloads on NI's Maschine Plus Lab page. The file is
`ni-maschine-plus-developer-congatec-sda-MAS_STA_BOARD_v1-2.4.0.wic.bz2`,
about 986 MB.

The simplest way to write it is balenaEtcher. NI says recent versions "take
the `.wic.bz2` as it is". Choose the stick, and nothing else, as the target.

NI's terminal method for macOS is `bzcat` and `dd`. **Writing to the wrong
disk number erases that disk, your Mac's included: check it twice.**

```sh
diskutil list                      # find the stick: /dev/diskN
diskutil unmountDisk /dev/diskN
bzcat ni-maschine-plus-developer-congatec-sda-MAS_STA_BOARD_v1-2.4.0.wic.bz2 \
  | sudo dd of=/dev/rdiskN bs=4m   # rdiskN, the faster device NI names
diskutil eject /dev/diskN
```

### 4. Boot the Maschine+ from the stick

*Reversible: unplug the stick and the device starts its usual system.*

Switch the Maschine+ off. Plug the stick into a USB port, then switch the
device on. It starts from the stick. On the first start, `/data` grows to fill
the rest of the stick. NI's hardware demo appears on the left screen and a
text console on the right one.

**On the stick, `root` logs in with no password and SSH is on.** Use it only
on networks you trust.

### 5. Turn on the USB link to the Mac

*Reversible: `ni-system-tools-cli otg off`, or switch the device off.*

Connect the Maschine+ to the Mac with a USB cable. Use the port NI calls the
OTG port: the computer port, the one Controller mode uses (that it is the
same port is not yet checked). Plug a USB keyboard into the other USB port.
It types on the console on the right screen, where `root` is logged in. Type:

```sh
ni-system-tools-cli otg set ethernet midi
```

With ethernet, NI says, the switch "takes 5 s or more". The device now appears on
the Mac as a USB network device and as a MIDI device named "MASCHINE Plus".

**Type this again after every restart of the Maschine+.** The setting does not
survive a restart, and without it the daemon finds no MIDI port.
The device is at `192.168.99.1` on that link. From here on, work from the
Mac over SSH:

```sh
ssh root@192.168.99.1      # no password
```

If ssh complains that the host key changed, the image made a new one:
`ssh-keygen -R 192.168.99.1`, then try again.

### 6. Build the daemon and copy it onto the stick

*Reversible: delete `/data/pt-maschine`.*

On the Mac, in this repository:

```sh
flox activate -- task maschine:build
```

This writes `packages/maschine-plus/bin/pt-maschine-linux-amd64`, a static
x86-64 Linux program, plus its SHA-256. Copy both to the stick the way NI
suggests, by streaming a tar over SSH:

```sh
tar -C packages/maschine-plus/bin -cf - pt-maschine-linux-amd64 pt-maschine-linux-amd64.sha256 \
  | ssh root@192.168.99.1 'mkdir -p /data/pt-maschine && tar -C /data/pt-maschine -xf -'
ssh root@192.168.99.1 'cd /data/pt-maschine && sha256sum -c pt-maschine-linux-amd64.sha256'
```

The second line checks the copy. It needs `sha256sum` on the device, which is
not checked yet. If it is missing, skip the check.

### 7. Start the daemon

*Reversible: Ctrl-C stops it. Then reboot, or start the two services again
(below).*

Over SSH, stop NI's demo and the console. The demo holds the panel and the
left screen, and the console holds the right screen. Then start the daemon:

```sh
ssh root@192.168.99.1
systemctl stop ni-maschine-plus-demo ni-mh1071-console
/data/pt-maschine/pt-maschine-linux-amd64
```

To keep it running after you log out, start it detached and keep its output
in a file:

```sh
cd /data/pt-maschine && setsid ./pt-maschine-linux-amd64 > run.log 2>&1 < /dev/null &
```

With no options, the daemon uses the panel, both screens and the USB MIDI
gadget it finds, and serves video at `ws://192.168.99.1:7177/ptm` on the USB
link only. When it is up, it prints one line:

```
pt-maschine ready backend=device video=ws://192.168.99.1:7177/ptm midi=/dev/snd/midiC1D0
```

The screens show "waiting for patchtogether.live" until the app connects.

Useful options:

| option | what it does |
|---|---|
| `--counts-per-detent 10` | Knob sensitivity. The panel's knob counter runs 0 to 999 and wraps. This many steps make one detent, and one detent moves a parameter 1%. **10 is a guess: tune it here.** |
| `--midi /dev/snd/midiCxD0` | Use this MIDI device if `auto` picks the wrong one (`cat /proc/asound/cards` lists them). `auto` picks the sound card that belongs to the USB gadget, by where it sits in `/sys`, not by its name: on system 2.4.0 the gadget card is named "MAS…", like the panel's own audio card. |
| `--allow-origin https://…` | Let another page origin open the video socket. patchtogether.live, dev, autotest, the PR previews and localhost are allowed already. |
| `--listen 192.168.99.1:7177` | Where the video socket listens. The device has no firewall, so keep it on the USB link. |

### 8. Connect from the browser

*Reversible.*

On the Mac, open patchtogether.live (or a PR preview) in Chrome 147 or newer.
Add a Maschine Control module and press Connect. Chrome asks twice. Allow MIDI
with SysEx, so the panel works. Allow access to devices on your local network,
so video can reach `192.168.99.1`. If the socket cannot open, the app sends
video over MIDI instead, slower. On the owner's Mac, Edge never asked about the
local network (macOS blocked it), so in Edge video always goes over MIDI.

There is nothing to assign. The panel follows the rack: see
[docs/maschine-modes.md](../../docs/maschine-modes.md) for what each button,
pad and knob does.

### Going back

*Reversible, all of it.*

1. Ctrl-C the daemon. You can also just switch the device off.
2. Optional, to get the demo and console back without a reboot:
   `systemctl start ni-mh1071-console ni-maschine-plus-demo`.
3. Optional: `ni-system-tools-cli otg off`.
4. Switch the Maschine+ off, unplug the stick and switch it on again. It
   starts its usual system, untouched. The unlock from step 2 stays.

To install a newer developer image later, write it to the stick again. That
erases `/data`, so copy the daemon again afterwards.

**Never run these on the device:** `ni-factory-reset`, `ni-boot-selector`
and `ni-barebox-editenv`. NI warns that they erase user data or change what
boots. This route needs none of them. Neither the Reflasher nor any write
to `/dev/mmcblk1*` is part of it.

---

## Not yet proven on hardware

Settled on the owner's device (2026-12-22): the MIDI port's name on the Mac
(the app finds "MASCHINE Plus"), which card the gadget is (see `--midi`),
ethernet and MIDI together on macOS, and Chrome's local-network prompt (it
works; Edge never shows it).

Settled on the owner's device (2026-12-23):

- **Pads.** Measured with `PT_MASCHINE_LOG_PADS=1`, the owner pressing one pad
  softly, at medium strength and hard. A soft or medium press sends a SWITCH
  on and off and nothing else; a hard press sends a HIT on and off and nothing
  else; pressure reports stream in between, about every 25 ms. The daemon
  takes either kind as the press and its release (`PadTracker`), so soft
  presses play. A press arrives with a value from about 23 (soft) to 245
  (hard); ordinary hits came in at about 260 to 480. Velocity is
  `127 × sqrt(value ÷ 400)`, from 1 to 127 (`PadVelocity`): 23 plays at 30,
  245 at 99, 400 and above at 127. The owner confirmed light presses are
  picked up.
- **The USB MIDI port can drop and come back.** The gadget's device file went
  away for a moment and the daemon used to exit on the read error, which left
  the app stuck on "Maschine not ready". It now closes the port, tries to
  open it again every 500 ms and carries on. The fix is on the device; a drop
  has not been seen since.

Still open:

- **The panel reports for version 2.** Buttons, pads and the 4-D encoder are
  read from the byte layout NI describes in the header of
  `/usr/bin/ni-maschine-plus-demo` (no code of that script is used): report
  0x01 carries the buttons as bits 0..79 and the 4-D encoder's position in the
  low four bits of byte 10; report 0x02 carries pad events, three bytes each.
  No real report of those has been read yet.
- **The lights.** Reports 0x80 and 0x81, one byte per LED, also from NI's
  description. Not yet seen on the panel, and nor has how the flashing states
  look.
- **Knob feel.** `--counts-per-detent 10` is a guess, and so is the direction
  of turn.
- **Pad feel.** The velocity curve above is fitted to three presses; it may
  want tuning once played for a while.
- **Speed.** The app sends up to 15 frames a second per screen, or 5 over the
  MIDI fallback. The JPEG decode time on the device's Atom CPU is not
  measured.
- **Screen edges.** NI says the case covers the bottom two rows of each
  screen. The daemon keeps them black and draws nothing below row 270.

## What is tested

The Go tests and the round trip run **on this computer only**. Go is in this
package's own Flox environment and in no CI lane.

| command | what it runs |
|---|---|
| `flox activate -- task maschine:test` | Go unit tests, with the race detector. They cover the protocol (checked byte for byte against the app's own encoders), the WebSocket server and its origin allowlist, the panel report parsers (knobs, buttons, pads, the 4-D encoder) and the LED reports, the drawing of all four screen modes, and the daemon end to end on the fake device. |
| `flox activate -- task maschine:build` | The device binary (static, checked as x86-64 Linux) and a fake-device binary for this computer. |
| `flox activate -- task maschine:roundtrip` | The app's real session (`MaschineController`, with the modes), frame pump and both video links against the daemon binary's fake device. The run covers the handshake, names and colours on the screen, the lights reaching the panel, a knob turn becoming a parameter write, a screen button changing the lane, a pad launching a clip, a keyboard pad playing a note, the mode's name over the screen, a refused page origin, video mode over the WebSocket with acks, and the MIDI fallback with acks. |

CI sees the daemon in one place:
`scripts/maschine-plus-protocol-vectors.test.ts`, part of
`task test:scripts`. It rebuilds `testdata/protocol-vectors.json` from the
app's encoders and fails if the committed file differs. The Go tests read the
same file. When the protocol changes, regenerate the file with
`UPDATE_MASCHINE_VECTORS=1 flox activate -- task test:scripts`, review the
diff, then run `task maschine:test` until it passes. CI cannot tell whether
that last step was done.

To try the fake device by hand:

```sh
flox activate -- task maschine:build
packages/maschine-plus/bin/pt-maschine --backend fake
# then, from another terminal:
open http://127.0.0.1:7177/debug/screen/0.png                 # the left screen
curl -X POST 'http://127.0.0.1:7177/debug/turn?slot=0&detents=2'   # knob 1, two clicks
curl -X POST 'http://127.0.0.1:7177/debug/nav?detents=1'           # the 4-D encoder
curl -X POST 'http://127.0.0.1:7177/debug/press?button=56&down=1'  # CHANNEL down (down=0: up)
curl -X POST 'http://127.0.0.1:7177/debug/hit?pad=12&velocity=100' # a pad (velocity=0: let go)
curl http://127.0.0.1:7177/debug/state                             # what it was told, and the lights
```

On the fake device, raw MIDI goes over a TCP socket at `127.0.0.1:7178` in
place of the USB port. The `/debug` pages exist only on the fake device.

## Layout

| path | what it is |
|---|---|
| `cmd/pt-maschine` | the program and its options |
| `internal/protocol` | the wire protocol: SysEx messages, PTMF frames, chunks, acks |
| `internal/daemon` | wires the protocol to a device: knobs, buttons and pads out; names, lights and video in |
| `internal/surface` | what the app has told the device |
| `internal/render` | draws the two 480×272 screens; decodes JPEG |
| `internal/link` | the video WebSocket and its origin allowlist |
| `internal/device` | the interfaces a device backend provides |
| `internal/hw` | the real backend: usbfs panel, framebuffers, raw MIDI (Linux) |
| `internal/fake` | the fake backend and its debug pages |
| `harness` | the app ⇄ daemon round trip |
| `scripts/build-target.sh` | the device build |
| `testdata` | the shared protocol vectors and two test frames |
