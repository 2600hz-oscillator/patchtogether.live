# MASCHINE CONTROL protocol, version 1 (app ⇆ Maschine+ daemon)

The `maschineControl` module drives a Maschine+ that runs our own daemon. The
app owns what the device shows: every encoder's name, colour and value, and each
screen's picture. The device owns no param knowledge at all. It draws what it is
told and reports encoder turns.

**Single source of truth:**
`packages/web/src/lib/control/maschine/maschine-protocol.ts`. This page describes
that file for the daemon's authors. If the two disagree, the code wins and this
page is fixed. Byte vectors for every message are pinned in
`maschine-protocol.test.ts` next to it. Change the protocol by changing that file,
its tests and this page together, and bump `MASCHINE_PROTOCOL_VERSION` on any
change an older daemon cannot follow.

## Two planes

| plane | carrier | direction |
|---|---|---|
| control | USB MIDI, channel 1, on the Maschine+'s own MIDI gadget port | both ways |
| video | WebSocket over USB Ethernet; SysEx on the control port as a fallback | app → device |

The computer sees the gadget's MIDI port as **`MASCHINE Plus`**. A stock
Maschine+ shows up under the same name, so the name only finds a candidate. The
app matches any port whose name contains `MASCHINE Plus` or `PT Maschine`
(case-insensitive, `MASCHINE_PORT_NAMES`), says HELLO, and sends nothing else
until a matching HELLO reply arrives. If none arrives within
`MASCHINE_HELLO_TIMEOUT_MS` (2 s) the app reports "no answer" but keeps
listening, so a daemon that starts late still connects.

## Control plane

### Device → app

| message | bytes | meaning |
|---|---|---|
| encoder turn | `B0 <cc> <v>` | encoder `cc − 14` (CC 14..21 = encoders 1..8, left to right; 0..3 sit under the left screen, 4..7 under the right). `v` is a 7-bit two's-complement step count: 1..63 clockwise, 65..127 counter-clockwise (127 = −1). 0 and 64 are ignored. |
| HELLO reply | `F0 7D 50 54 4D 02 <version> F7` | answer to HELLO with `MASCHINE_PROTOCOL_VERSION` (1). Send it again after a restart: the app then repaints everything. |
| FRAME ACK | `F0 7D 50 54 4D 31 <screen> <seq> <result> F7` | one per video frame, by either transport. `result` 0 = on the panel, 1 = thrown away (undecodable, incomplete or superseded). Always sent on the control plane. |

### App → device (SysEx)

All SysEx is `F0 7D 'P' 'T' 'M' <cmd> <payload…> F7` (`F0 7D 50 54 4D … F7`).
`7D` is the non-commercial manufacturer id; the `PTM` tag keeps it apart from
other `7D` traffic, including the PTZ helper's `7D 'P' 'T' 'Z'`. Every payload
byte is 7-bit. Text is printable ASCII (0x20..0x7E); anything else is sent as
`?`.

| cmd | name | payload |
|---|---|---|
| `01` | HELLO | none |
| `10` | SLOT LEGEND | `<slot> <r hi> <r lo> <g hi> <g lo> <b hi> <b lo> <label…>` — colour channels are 8-bit, sent as top bit then low seven bits; label at most 16 characters |
| `11` | SLOT VALUE | `<slot> <pos msb> <pos lsb> <text…>` — position 0..16383 (14-bit, 7 bits per byte), text is the value already formatted with units, at most 12 characters |
| `12` | SLOT CLEAR | `<slot>` — the encoder has no assignment |
| `20` | SCREEN MODE | `<screen> <mode> <title…>` — mode 0 = draw the four legends under this screen, 1 = show the video stream (legends as an overlay strip); title at most 24 characters |
| `30` | FRAME CHUNK | video fallback, below |

The app sends only what changed since the device last heard. Turning an encoder
moves the assigned param; the app then sends that slot's new SLOT VALUE.

## Video plane

### The picture

| | value | constant |
|---|---|---|
| size | 480 × 272 per screen, the panel's native size | `MASCHINE_VIDEO.width/height` |
| visible rows | the picture is fitted into the top 270 rows, keeping its aspect and centred; rows 270–271 (hidden by the case) are black | `MASCHINE_VIDEO.visibleHeight` |
| format | baseline JPEG, quality 0.6 (the panel is RGB565, so finer is wasted) | `MASCHINE_VIDEO.jpegQuality` |
| rate | at most 15 frames a second per screen over the socket, 5 over SysEx | `MASCHINE_VIDEO.maxFps`, `sysexMaxFps` |
| in flight | at most 1 frame per screen sent and not yet acknowledged; a frame that cannot go is dropped, never queued | `MASCHINE_VIDEO.inFlight` |
| ack timeout | after 250 ms without a FRAME ACK the app stops waiting for that frame | `MASCHINE_VIDEO.ackTimeoutMs` |

A screen in legends mode gets no frames. A screen gets frames only while the app
is connected and the screen is set to a video module.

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
that the player has to accept. Firefox and Safari are not known to allow it, so
there the app falls back to SysEx. While the socket is open, frames go over it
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

The fallback shares the MIDI port with the encoder values, so a large frame can
delay a value update. Its throughput has not been measured on hardware.

## Not decided yet

- Achieved frame rate, socket and SysEx throughput, and the cost of encoding on
  the app side: all unmeasured until there is a device.
- The legends drawing (fonts, layout, the overlay strip in video mode) is the
  daemon's.
