# MetaModule bridge protocol, version 1

How the app moves the eight Out jacks of a 4ms MetaModule: MIDI control changes
over USB, turned into volts by a patch file we ship for it.

**Single source of truth:** `packages/dsp/src/lib/mm-wire.ts`. The sender, the
audio-thread tap, the patch file, the bench page and the fake MetaModule all use
it. If this page disagrees, the code wins and this page is fixed. Change the
numbers there, here and in the patch file together, and raise `MM_WIRE_VERSION`
for any change an older patch file cannot follow.

Nothing here has been tried on a real MetaModule yet. "Read in the source" below
means 4ms's public firmware, tag `firmware-v2.4.3`.

## Set these once, on the MetaModule

| Setting | Value |
|---|---|
| Settings, Prefs, USB, USB Mode | Device Only (or Auto) |
| Settings, Prefs, USB, Device Mode | MIDI |
| Settings, Prefs, MIDI, 14-bit CC | on |

Unplug and replug the cable after changing the USB settings. The computer then
sees a port called `MetaModule MIDI`, in and out.

14-bit CC is one switch for the whole MetaModule. With it on, every patch reads
CC 32 to 63 as fine bytes. With it off the bridge still works, in steps of 79 mV
instead of 0.6 mV.

## What is sent

Everything goes out on channel 1. The patch listens on every channel.

| CC | Fine byte | Direction | What it is |
|---|---|---|---|
| 20 to 27 | 52 to 59 | app to MetaModule | OUT 1 to OUT 8 |
| 28 | 60 | app to MetaModule | the zero line |
| 102 | | app to MetaModule | ping: a count from 0 to 127 |
| 103 | | MetaModule to app | the same value back |
| 104 | | both | a second kind of ping, for the bench: MIDI Feedback answers it |
| 105, 106 | | MetaModule to app | knob A and In 1, bench patch only |

No SysEx, notes, Program Change or clock. (The bench page has a Program Change
button; the bridge itself never sends one.)

### Volts and numbers

    n = 8128 + volts x 1625.6        held between 0 and 16256

| Volts | n | coarse, fine |
|---|---|---|
| -5 | 0 | 0, 0 |
| 0 | 8128 | 63, 64 |
| +1 | 9754 | 76, 26 |
| +5 | 16256 | 127, 0 |

One step is 0.615 mV. 16256 is the top because the MetaModule turns a CC into
`n x 10 / 16256` volts and holds it between 0 and 10 V. A jack on the LZX range
stops at 9753, one step under 1 V, so it never asks for more than 1 V.

### The zero line

A CC only makes 0 to +10 V. To reach below zero the patch takes 5 V off. If the
patch did that by itself, all eight jacks would sit at -5 V from the moment it
loads until the app connects, and again whenever the USB cable is pulled: the
firmware sets every CC-driven input to 0 V when no MIDI connection is up. So the
app sends the 5 V as well, as CC 28 and 60 with n = 8128, and the patch subtracts
it. With no app the sum is 0 - 0 = 0 V.

So a pulled cable drops every jack to 0 V. It does not hold them. A gate cannot
stick high this way. After a replug the app must send all nine numbers again.

The nine numbers go out in one send, the zero line first. While they are being
read a jack can dip below 0 V for well under a millisecond, once per connect.

### Order

Coarse, then fine, in one send with one time. The coarse byte acts at once and
resets the fine one, so for a moment the jack is up to 78 mV below where it is
going. If only the fine byte changed it is sent alone. Fine first would be wrong:
the coarse byte would then wipe it.

### What a jack's number means

Each jack has a class and a range. Both live in the app only.

| Class | Range | App value x | Volts |
|---|---|---|---|
| cv | Eurorack | -1 to +1 | 5x |
| cv | LZX | 0 to 1 | x |
| pitch | Eurorack | 1.0 per octave, 0 is C4 | x, held to -5 to +5 |
| pitch | LZX | the same | x, held to 0 to 1 |
| gate | Eurorack | high from 0.5, low under 0.4 | 5 or 0 |
| gate | LZX | the same | 1 or 0 |

The numbers saved for class (0 cv, 1 pitch, 2 gate) and range (0 LZX, 1 Eurorack)
are never renumbered.

### Rate

At most 250 updates a second for one jack, and only when its number changed. That
cap is a guess until it is measured. A gate or pitch change is stamped with the
exact sample it happened on; cv is looked at on a 4 ms grid.

### The ping

The patch answers through a stock "CV to MIDI CC" module. It looks 200 times a
second and speaks only when its value changes, so an answer can take 5 ms longer
than the wire, and a ping that repeats the last value gets none. Count up, and do
not read one missed answer as a missing patch.

## Held back for later

A later patch will take a once-a-field ramp from the video rack on In 2 and draw
shapes locked to the frame. Version 1 leaves room for it and uses none of it:

- 14-bit CCs 14 to 19 and 29 to 31 (fine bytes 46 to 51 and 61 to 63);
- 7-bit CCs 107 to 111;
- In 2 and GateIn 1 on the MetaModule's panel;
- module numbers in the patch file, which only ever grow at the end.
