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
| 102 | | app to MetaModule | ping: a count from 1 to 127 |
| 103 | | MetaModule to app | the same value back |
| 104 | | both | a second kind of ping, for the bench: MIDI Feedback answers it |
| 105, 106 | | MetaModule to app | knob A and In 1, bench patch only |
| 14 to 19, 29 to 31, 107 to 112 | 46 to 51, 61 to 63 | | the sync patches only, see below |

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

The count goes from 1 to 127 and round again. **It is never 0**, because 0 is what a
patch says once when it is opened. A patch that has just been opened has every
input at 0, the zero line too, so the next jack to change would sit 5 V too high.
In 4ms's code a jack asked for 1 V gave 6. So when the app hears 0 on CC 103 it
sends everything again, the zero line first. A jack that changes in the moment
between can still jump, so unplug the Out jacks before opening another patch.

## The sync patches

`pt-sync-1.yml` ("PT Sync 1") takes a once-a-field ramp and draws bars that stand
still on the screen, on Out 1 to Out 3. It does not listen to the jack numbers
above, and the bridge patch does not listen to these.

`pt-sync-jacks-1.yml` ("PT Sync Jacks 1") is the same patch with more after it: Out 4
to Out 8 follow CCs 23 to 27 and the zero line, through the same two modules as in
the bridge patch. They do not wait for a field and do not need a ramp. It is a file
of its own because it costs more CPU, and nobody knows yet how much there is.

| Patch | Out 1 to 3 | Out 4 to 8 |
|---|---|---|
| PT Bridge 1 | jacks | jacks |
| PT Sync Jacks 1 | shapes | jacks |
| PT Sync 1 | shapes | nothing, 0 V |

### The ramp

A voltage that climbs from 0 to 1 V down each field, into **In 2**. An LZX DWO3 in
a locked vertical range is the intended source. The MetaModule never sees video
sync. Everything is worked out from where the ramp is at that moment, so the same
ramp gives the same voltage in every field. Knob A on the panel makes up for a
ramp between 0.83 and 1.19 V tall.

### Controls, app to MetaModule

| CC, for Out 1, 2, 3 | Fine byte | Control | App value | Number |
|---|---|---|---|---|
| 14, 15, 16 | 46, 47, 48 | phase | 0 to 1, one whole bar | value x 16256 |
| 17, 18, 19 | 49, 50, 51 | shape | 0 soft to 1 hard | value x 16256 |
| 29, 30, 31 | 61, 62, 63 | level | 0 to 1 V | value x 16256 |
| 107, 108, 109 | | bars | 1 to 32, whole | 4 x (bars - 1) + 2 |

The same clamping rule as the jacks: held inside the limits before it is turned
into a number, and not-a-number becomes the lowest value, which for level is dark.
There is no zero line, because nothing here goes below 0 V. A pulled cable reads
as level 0.

Bars takes one plain CC. The patch gives four CC steps to each whole number and
the app aims at the middle of the four, so a small error cannot give a part bar.

### A cable on top of the knob

Phase, shape and level each have an input on the module, `sync1_phase_cv` and so
on. Bars has none. The patch knows nothing of this: the app adds the two and sends
one number.

    number = knob x 16256 + cable x 8128        cable held to -1 to +1

That is the app's usual rule for cv: 0 leaves the knob alone and -1 to +1 spans the
whole range. Shape and level stop at their ends. Phase goes round, because one end
of a bar is the other end of the next, so a saw scrolls without a jump. A 0 to 1
envelope moves a control by half its range.

The audio thread looks at these cables 120 times a second, about twice a field.
The change is stamped with its sample and then waits for the next field like any
other.

### The frame latch

Every control goes through a sample and hold in the patch, clocked by the ramp
falling back to the top: under about 0.19 V counts as a new field, and the ramp
must pass 0.22 V before the next one can. A control that arrives mid-field waits.
One case is left open: if the top of a field falls between the coarse byte and the
fine byte of one change, that field is drawn with the coarse value, up to 1/127
off. The next field is right. A control that a cable keeps moving meets this more
often than a knob does.

### No ramp

With no new field for about 0.2 seconds the three outputs go to 0 V, whether
nothing is plugged in or the ramp is stuck. They come back by themselves.

### What it sends back

| CC | What it is |
|---|---|
| 103 | the ping's value, as from the bridge |
| 112 | the ping's value again, from PT Sync Jacks 1 only: "I play Out 4 to Out 8 too" |
| 111 | the ping's value again: "I am a sync patch". Always last |
| 110 | the ping's value while a ramp is running, 0 while none is |

The app sends the sync controls only after it has heard 111, and stops when the
patch answers pings without it. CC 110 also speaks between pings, the moment the ramp stops or starts.

### Which modules it uses

Checked in the source of firmware v2.4.3 and of the plugin versions that tag pins.
All are built in: 4ms SISM, SH and Slew; HetrickCV Comparator, PhasorSubstepShape
and PhasorToLFO; Audible Instruments Blinds; RackCore CV-CC. The code of the 4ms
SH samples "Clock In" when "Sample In" goes high, the opposite of the two labels.
The patch follows the code. If a control never takes effect on the real thing,
look there first.

### What it cannot do, and where the picture lands

It can only draw what changes from top to bottom. One NTSC line is about 6 samples
at 96 kHz and 3 at 48 kHz, so nothing inside a line is possible.

4ms measured the delay from an input jack to an output jack on a scope, with a
simple mixer patch: 0.8 to 0.9 ms at 96 kHz with a block of 16, and about 3.9 ms at
48 kHz with a block of 64 (their forum, 30 September 2025). Each cable inside a
patch adds one sample; this one has four more than theirs or so, about 0.05 ms.

| | Lines in 0.9 ms | Lines in 3.9 ms | Lines hidden at the top |
|---|---|---|---|
| NTSC | 14 | 61 | about 20 |
| PAL | 14 | 61 | about 25 |
| 720p at 60 | 41 | 176 | 30 |
| 1080i at 60 | 30 | 132 | about 22 |

Hence 96 kHz and a block of 16, which the patch file asks for. In HD the seam
shows even then. Not yet measured with this patch.

## The scope patch

`pt-scope-1.yml` ("PT Scope 1") uses no MIDI and needs no app. It puts known tones on
the Out jacks, so that a scope can show what the jacks really do. Every tone is 5 V
either side of 0, worked out sample by sample from a cosine, so none of them is
weaker before it reaches the converter.

| Out | Signal | Means something at |
|---|---|---|
| 1 | sine, 1 kHz, the reference | 48 and 96 kHz |
| 2 | sine, 15,734 Hz, 480i's line rate | 48 and 96 kHz |
| 3 | sine, 31,469 Hz, twice that | 96 kHz only |
| 4 | sine, 40 kHz | 96 kHz only |
| 5 | sine, 45 kHz | 96 kHz only |
| 6 | square, 60 Hz | 48 and 96 kHz |
| 7 | In 1, unchanged | 48 and 96 kHz |

Why measure: the converter is a TI PCM3168A. Its datasheet (SBAS452A) keeps the
digital filter flat to 0.454 of the sample rate, 43.6 kHz at 96 kHz, and its output
stage 0.18 dB down at 44 kHz. Two things keep that from being the answer. Nothing is
published about 4ms's circuit between the chip and the jack. And 4ms's driver holds
the chip in its single-rate mode at every sample rate (`codec_PCM3168.cc`), which the
datasheet supports only below 50 kHz. At 96 kHz the chip is outside its own table.

## Free numbers

None are left of the CCs first held back; 112 is one more, and like 102 to 111 it
has no meaning in MIDI. GateIn 1 is still unused. Module numbers
in each patch file only ever grow at the end.
