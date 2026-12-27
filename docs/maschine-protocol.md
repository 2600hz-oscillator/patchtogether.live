# MASCHINE CONTROL protocol, version 2 (app ⇆ Maschine+ daemon)

The `maschineControl` module drives a Maschine+ that runs our own daemon. The
app owns everything the device shows: every knob's name, colour and value, each
screen's title, colour, mode and picture, the big message over a screen, and
every light. The device holds no knowledge of params, modes or the rack. It
draws what it is told and reports what the player does: knob turns, button
presses, pad hits and the 4-D encoder. What the app does with those is in
[maschine-modes.md](maschine-modes.md).

**Single source of truth:**
`packages/web/src/lib/control/maschine/maschine-protocol.ts`. This page describes
that file for the daemon's authors. If the two disagree, the code wins and this
page is fixed. Byte vectors for every message are pinned in
`maschine-protocol.test.ts` next to it, and in
`packages/maschine-plus/testdata/protocol-vectors.json`, which the daemon's own
tests read, so both ends are checked against the same bytes. Change the
protocol by changing that file, its tests and this page together, regenerate
the vectors (`UPDATE_MASCHINE_VECTORS=1`), and bump `MASCHINE_PROTOCOL_VERSION`
on any change an older daemon cannot follow.

Version 2 (2026-12-23) added buttons, pads, the 4-D encoder, the lights, screen
colours, the big message and two screen modes. The app refuses a version-1
daemon, which only sends knob turns.

## Two planes

| plane | carrier | direction |
|---|---|---|
| control | USB MIDI on the Maschine+'s own MIDI gadget port (channels 1, 2 and 3) | both ways |
| video | WebSocket over USB Ethernet; SysEx on the control port as a fallback | app → device |

The computer sees the gadget's MIDI port as **`MASCHINE Plus`**. A stock
Maschine+ shows up under the same name, so the name only finds a candidate. The
app matches any port whose name contains `MASCHINE Plus` or `PT Maschine`
(case-insensitive, `MASCHINE_PORT_NAMES`), says HELLO, and sends nothing else
until a matching HELLO reply arrives. If none arrives within
`MASCHINE_HELLO_TIMEOUT_MS` (2 s) the app reports "no answer" but goes on
saying HELLO, every second for the first ten seconds and every five seconds
after that, so a daemon that starts late still connects.

**Losing the device and finding it again.** The app keeps its mode, lane and
view while the device is gone, and lets go of anything held down. It says HELLO
again, and repaints when the reply comes, when:

- the daemon says it has started (see below);
- the MIDI port comes back after it went away;
- the video socket opens again after it dropped (the daemon restarted);
- 12 video frames in a row time out with nothing heard from the device;
- the computer has slept;
- the player presses Connect.

The daemon sends its HELLO reply once, unasked, when it starts and each time its
MIDI port opens again. The app then repaints without saying HELLO. A daemon
built before 2026-12-26 does not do this: if it restarts while the app has no
video socket and sends no frames, nothing notices until the player presses
Connect. The bytes are the same either way, so the protocol version is too.

A socket that does not open, or drops, is tried again after 2 s, then 4 s and so
on up to a minute, but never when the browser would ask the player something.

## Control plane

### Device → app

Channels are counted from 1 here; on the wire channel 1 is `0`.

| message | bytes | meaning |
|---|---|---|
| knob turn | `B0 <cc> <v>` | knob `cc − 14` (CC 14..21 = knobs 1..8, left to right; 0..3 sit under the left screen, 4..7 under the right). `v` is a 7-bit two's-complement step count: 1..63 clockwise, 65..127 counter-clockwise (127 = −1). 0 and 64 are ignored. |
| 4-D encoder turn | `B0 16 <v>` | CC 22 on channel 1, the same form as a knob. One count is one click. |
| button | `91 <id> 7F` pressed, `81 <id> 00` released | channel 2, the note number is NI's button number (table below). The 4-D encoder's push and its four tilts are buttons too. A note on with velocity 0 also means released. Releases matter: the app reads a SHIFT tap (down then up with nothing between) as a gesture of its own. |
| pad | `92 <pad> <velocity>` hit, `82 <pad> 00` released | channel 3. Pad 0 is the top left, pad 15 the bottom right, row = pad ÷ 4. Velocity 1..127, from how hard the pad was hit. The panel reports a soft press as a SWITCH and a hard one as a HIT, never both (measured on the owner's device); the daemon takes either and sends velocity `127 × sqrt(value ÷ 400)` of the press value. |
| HELLO reply | `F0 7D 50 54 4D 02 <version> F7` | answer to HELLO with `MASCHINE_PROTOCOL_VERSION` (2). One the app did not ask for means the daemon started or its MIDI port came back, and the app repaints everything. |
| FRAME ACK | `F0 7D 50 54 4D 31 <screen> <seq> <result> F7` | one per video frame, by either transport. `result` 0 = on the panel, 1 = thrown away (undecodable, incomplete or superseded). Always sent on the control plane. |

The pedal, microphone and power detection bits in the panel's report are not
buttons and are never sent (`MASCHINE_FLAG_BITS`: 1, 32, 63).

**Button numbers** (`MaschineButton`):

| id | button | id | button | id | button |
|---|---|---|---|---|---|
| 0 | 4-D encoder push | 24 | PAD MODE | 45 | PLAY |
| 2 | 4-D encoder up | 25 | KEYBOARD | 46 | REC |
| 3 | 4-D encoder right | 26 | CHORDS | 47 | STOP |
| 4 | 4-D encoder down | 27 | STEP | 48 | MACRO |
| 5 | 4-D encoder left | 28 | FIXED VEL | 49 | SETTINGS |
| 6 | SHIFT | 29 | SCENE | 50 | right arrow |
| 7 | screen button 8 | 30 | PATTERN | 51 | SAMPLING |
| 8..15 | group A..H | 31 | EVENTS | 52 | MIXER |
| 16 | NOTES | 33 | VARIATION | 53 | PLUG-IN |
| 17 | VOLUME | 34 | DUPLICATE | 56 | CHANNEL |
| 18 | SWING | 35 | SELECT | 57 | IDEAS |
| 19 | TEMPO | 36 | SOLO | 58 | BROWSER |
| 20 | NOTE REPEAT | 37 | MUTE | 59 | left arrow |
| 21 | LOCK | 38 | PITCH | 60 | FILE |
| 22 | footswitch tip | 39 | MOD | 61 | AUTO |
| 23 | footswitch ring | 40 | PERFORM | 64..70 | screen buttons 1..7 |
| | | 41 | RESTART | 71 | 4-D encoder touched |
| | | 42 | ERASE | 72..79 | knob 8..1 touched |
| | | 43 | TAP | | |
| | | 44 | FOLLOW | | |

### App → device (SysEx)

All SysEx is `F0 7D 'P' 'T' 'M' <cmd> <payload…> F7` (`F0 7D 50 54 4D … F7`).
`7D` is the non-commercial manufacturer id; the `PTM` tag keeps it apart from
other `7D` traffic, including the PTZ helper's `7D 'P' 'T' 'Z'`. Every payload
byte is 7-bit. Text is printable ASCII (0x20..0x7E); anything else is sent as
`?`. A colour is three 8-bit channels, each sent as its top bit then its low
seven bits (`<r hi> <r lo> <g hi> <g lo> <b hi> <b lo>`).

| cmd | name | payload |
|---|---|---|
| `01` | HELLO | none. The daemon starts a new session: it forgets every legend, screen setting and message, and answers with the HELLO reply. The lights stay as they are, so the panel does not blink; the app has to send all of them. |
| `10` | SLOT LEGEND | `<slot> <colour> <label…>` — label at most 16 characters |
| `11` | SLOT VALUE | `<slot> <pos msb> <pos lsb> <text…>` — position 0..16383 (14-bit, 7 bits per byte), text is the value already formatted with units, at most 12 characters |
| `12` | SLOT CLEAR | `<slot>` — nothing is under the knob |
| `20` | SCREEN MODE | `<screen> <mode> <title…>` — title at most 24 characters. Modes below. |
| `21` | SCREEN COLOUR | `<screen> <colour>` — the screen's title is drawn in it (a lane's colour) |
| `22` | MESSAGE | `<screen> <colour> <text…>` — a big message over the screen, at most 20 characters (`MASCHINE_OVERLAY_MAX`). Empty text takes it away. The app takes it away itself after 2 s; the daemon does not time it. |
| `30` | FRAME CHUNK | video fallback, below |
| `40` | LIGHTS | `<first> <byte…>` — the bytes of LEDs `first`, `first + 1`, … Bytes past LED 102 are ignored. |

**Screen modes:**

| mode | name | the screen shows |
|---|---|---|
| 0 | legends | the title and the four knobs under this screen |
| 1 | video | the video stream, with the four knobs in a strip over it |
| 2 | picture | the video stream only |
| 3 | eight legends | the title and all eight knobs, in two rows |

A screen in mode 1 or 2 gets frames; a screen in mode 0 or 3 gets none.

**Lights.** There are 103 LEDs, numbered as the panel's two LED reports
number them (`MaschineLed`): 0..61 are buttons, 62..86 the touch strip left to
right, 87..102 the pads (`87 + pad`). Each LED's byte is `colour << 2 | state`:

| state | meaning |
|---|---|
| 0 | dim |
| 1 | dim, flashing |
| 2 | bright |
| 3 | bright, flashing |

Colour 0 is off. Colours 1..16 run round the hue circle from red (1 red, 3
orange, 5 yellow, 7 green, 13 purple, …), 30 is grey and 31 white
(`MASCHINE_PALETTE`). Only the pads, the group buttons A..H, SAMPLING and the
4-D encoder's four arrows take a colour (`MASCHINE_COLOUR_LEDS`); every other
button is white, at the brightness its state says. The daemon passes each byte
to the panel as it is, so the flashing states are the panel's own; whether and
how fast they flash has not been seen on hardware yet.

Button LED numbers:

| led | button | led | button | led | button |
|---|---|---|---|---|---|
| 0 | CHANNEL | 20 | VOLUME | 41 | PLAY |
| 1 | PLUG-IN | 21 | SWING | 42 | REC |
| 2 | IDEAS | 22 | NOTE REPEAT | 43 | STOP |
| 3 | MIXER | 23 | TEMPO | 44 | SHIFT |
| 4 | BROWSER | 24 | LOCK | 45 | FIXED VEL |
| 5 | SAMPLING | 25 | PITCH | 46 | PAD MODE |
| 6 | left arrow | 26 | MOD | 47 | KEYBOARD |
| 7 | right arrow | 27 | PERFORM | 48 | CHORDS |
| 8 | FILE | 28 | NOTES | 49 | STEP |
| 9 | SETTINGS | 29..36 | group A..H | 50 | SCENE |
| 10 | AUTO | 37 | RESTART | 51 | PATTERN |
| 11 | MACRO | 38 | ERASE | 52 | EVENTS |
| 12..19 | screen buttons 1..8 | 39 | TAP | 53 | VARIATION |
| | | 40 | FOLLOW | 54 | DUPLICATE |
| | | | | 55 | SELECT |
| | | | | 56 | SOLO |
| | | | | 57 | MUTE |
| | | | | 58 | 4-D up |
| | | | | 59 | 4-D left |
| | | | | 60 | 4-D right |
| | | | | 61 | 4-D down |

The app sends only what changed since the device last heard: changed legends
and values, changed screen settings, and runs of changed LEDs (nearby changes
are joined into one run). Turning a knob moves the param under it; the app then
sends that knob's new SLOT VALUE.

## Video plane

### The picture

| | value | constant |
|---|---|---|
| size | 480 × 272 per screen, the panel's native size | `MASCHINE_VIDEO.width/height` |
| visible rows | the picture is fitted into the top 270 rows, keeping its aspect and centred; rows 270–271 (hidden by the case) are black | `MASCHINE_VIDEO.visibleHeight` |
| format | baseline JPEG, quality 0.6 (the panel is RGB565, so finer is wasted); 0.9 for a still the app draws, where small text rings at 0.6 | `MASCHINE_VIDEO.jpegQuality`, `stillJpegQuality` |
| rate | at most 15 frames a second per screen over the socket, 5 over SysEx | `MASCHINE_VIDEO.maxFps`, `sysexMaxFps` |
| in flight | at most 1 frame per screen sent and not yet acknowledged; a frame that cannot go is dropped, never queued | `MASCHINE_VIDEO.inFlight` |
| ack timeout | after 250 ms without a FRAME ACK the app stops waiting for that frame | `MASCHINE_VIDEO.ackTimeoutMs` |

A screen gets frames only while the app is connected and the screen is in mode
1 or 2 showing a video module, or in mode 2 showing a still the app draws
itself: the help pages, while IDEAS is held (2026-12-24). The device treats a
still like any frame. The app sends a still once, and again only when it
changes or the device did not show it (a Dropped ack, or no ack in time): the
device keeps showing the last frame it decoded.

### PTMF packet

One packet per frame per screen, little-endian:

| offset | size | field |
|---|---|---|
| 0 | 4 | magic `PTMF` (`50 54 4D 46`) |
| 4 | 1 | screen: 0 left, 1 right |
| 5 | 1 | format: 1 = JPEG |
| 6 | 2 | width (480) |
| 8 | 2 | height (272) |
| 10 | 1 | seq, 0..127 per screen, wraps; echoed in the FRAME ACK |
| 11 | 1 | reserved, 0 |
| 12 | 4 | payload length in bytes |
| 16 | n | payload (the JPEG) |

Example (`maschine-protocol.test.ts`): screen 1, seq 5, a 4-byte payload is
`50 54 4D 46 01 01 E0 01 10 01 05 00 04 00 00 00 FF D8 FF D9`.

### Over the WebSocket (preferred)

`ws://192.168.99.1:7177/ptm` (`MASCHINE_VIDEO_WS_URL`): the daemon's socket on
the USB Ethernet link. Binary messages; the app sends exactly one PTMF packet per
message. The daemon also accepts packets split or joined across messages and
resyncs on `PTMF`, and it checks the page's Origin against its own allowlist.

The app opens the socket inside the CONNECT click. Chrome 147+ allows `ws://` to
a private address from an https page after a one-time "local network" prompt
that the player has to accept. On the owner's Mac (2026-12-22) Edge never showed
that prompt: macOS blocked it (`ERR_ADDRESS_UNREACHABLE`), so Edge uses SysEx.
Firefox and Safari are not known to allow it either. While the socket is open, frames go over it
(no frame is taken while the socket's send buffer still holds bytes); while it is not
open — still opening, refused, or dropped — frames go over SysEx.

### Over SysEx (fallback)

The same PTMF packet, cut into slices of 256 bytes (`MASCHINE_SYSEX_CHUNK_BYTES`),
each slice 8-to-7 packed:

```
F0 7D 50 54 4D 30 <screen> <seq> <chunk msb> <chunk lsb> <count msb> <count lsb> <packed slice…> F7
```

`chunk` is 0-based and `count` is the number of chunks in the frame, both 14-bit
with seven bits per byte, high byte first. `seq` is the same as in the packet's
header. The daemon reassembles the chunks of one (screen, seq) and keeps only
one frame per screen at a time:

- a chunk with another seq gives up the frame still in progress;
- a bad chunk gives up its own frame: a count under 1, an index past the count,
  a slice over 256 bytes, a short slice that is not the last one, or a count
  that changed partway through;
- once a frame is given up, its late chunks are ignored until a chunk with
  another seq arrives, so one frame is never both dropped and shown.

Each frame given up is acknowledged with result 1. The app's
`MaschineChunkAssembler`, which the simulated device uses, follows the same
rules.

**8-to-7 packing.** Each group of up to seven bytes becomes one byte holding
their top bits (bit *i* = top bit of byte *i* of the group), then the group's
bytes with their top bit cleared. A short last group of *k* bytes becomes *k* + 1
bytes, so *n* bytes pack to *n* + ⌈*n*/7⌉. Example:
`80 01 FF 7F 00 81 40` packs to `25 00 01 7F 7F 00 01 40`.

One-chunk example, screen 1, seq 9, packet bytes `50 54 4D 46 80`:
`F0 7D 50 54 4D 30 01 09 00 00 00 01 10 50 54 4D 46 00 F7`.

The fallback shares the MIDI port with the knob values, so a large frame can
delay a value update. On hardware it was visibly slower than the socket; its
throughput has not been measured.

## Not decided yet

- Exact frame rates and throughput on hardware. Seen on the owner's device
  (2026-12-22): the socket in Chrome is smooth, SysEx in Edge is slow. Nothing
  is measured yet.
- How the legends, messages and the eight-legend layout are drawn (fonts,
  sizes) is the daemon's.
