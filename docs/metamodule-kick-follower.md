# The picture follows the kick, without the computer

A design note. Nothing here is built. The owner decides.

## What it does

BOHM's kick goes into a mult. One copy goes on to the sound as before. The other
goes into **In 1** on the MetaModule. The patch follows how loud the kick is and
puts a voltage out for an LZX input, such as a DWO3's frequency. Each kick pushes
the picture and lets it fall back.

    BOHM out -> mult -> the mixer, as before
                    \-> MetaModule In 1 -> how loud -> size -> an Out jack -> DWO3 frequency

## Why in the rack

The kick never leaves the rack, so it does not wait for a computer. Two things
take time:

- **The MetaModule itself**, from an input jack to an output jack. 4ms measured 0.8
  to 0.9 ms at 96 kHz with a block of 16, and about 3.9 ms at 48 kHz with a block
  of 64, using a simple mixer patch.
- **The follower.** It cannot know how loud a wave is before the wave has risen.
  Its Rise knob goes down to 1 ms. In 4ms's own code, run on a computer:

| Into In 1, 5 V tall | Half way up | Nearly all the way (90%) |
|---|---|---|
| a sudden step | 1.2 ms | 3.0 ms |
| a 200 Hz burst | 1.5 ms | 4.3 ms |
| a 50 Hz burst | 3.1 ms | 5.2 ms |

So at 96 kHz expect the picture to start moving 1 to 2 ms after the kick, to be
half way in 2 to 4 ms and all the way in 4 to 6. At 48 kHz with a block of 64, add
about 3 ms. A video field is 16.7 ms, so it lands in the field being drawn or the
one after.

The same thing through the computer means the ES-9, the browser's audio, then MIDI
back out. That is tens of milliseconds, so a frame or two late. That figure is an
estimate; bench line 26 will give a real one.

## What it needs

Only modules that come with the MetaModule:

| Module | Job | Set to |
|---|---|---|
| 4ms Follower | how loud In 1 is | Rise at its lowest, 1 ms. Fall about 150 ms to start with |
| one channel of a 4ms SISM | the size of the push | a fifth, so a 5 V kick gives 1 V |
| 4ms Slew | smooths the last steps | already there in our patches |

Two knobs are worth having on the panel: Fall (how slowly it lets go) and size.
Knob A is taken by the ramp size, so these would be B and C.

Two things to watch:

- **It shivers on a low note.** A 50 Hz kick dips a hundred times a second, and in
  the simulator the voltage dipped by half a volt while the note held. A longer
  Fall smooths it. A short, clicky kick hardly shows it.
- **Nothing stops at 1 V.** The size knob sets the top. Check it with a meter
  before it goes near an LZX input.

## Where it should live

The MetaModule plays one patch at a time, so this has to be settled first.

| | Its own patch | Folded into PT Sync Jacks 1 |
|---|---|---|
| While it plays you have | the kick, and room for more followers | the kick, the still bars and the app voltages |
| Inputs | In 1 | In 1. The ramp has In 2, so both fit |
| Outputs | any | none lost, if it is added to Out 8 |
| New modules | 4 or so in a small patch | 1 |
| CPU | little | a little on top of the biggest patch we have |
| If the CPU is too much | not likely | go back to PT Sync 1, and lose the kick and the app voltages together |

**It need not cost a jack.** The SISM behind Out 8 has a spare channel. Put the
follower there, and Out 8 is the app's voltage *plus* the kick. With nothing in
In 1 it is the plain Out 8 it was. With both, the app sets where the DWO3's
frequency sits and the kick pushes it from there.

This was tried in the simulator with a throwaway copy of the patch. With Out 8
asked for 0.25 V, a 5 V step took it to 1.25 V and it came back afterwards. That
also shows the 1 V warning is real. The extra module added about 1% to the time a
computer took to run the patch. That says nothing certain about the real unit.

## Recommendation

**Fold it into PT Sync Jacks 1, on Out 8, once the bench has shown that patch fits
the CPU at 96 kHz.** The kick is most useful when the bars and the app voltages are
there too, and this way it costs one module and no jack. Leave PT Sync 1 alone as
the small one to fall back on.

If PT Sync Jacks 1 does not fit, build the follower as its own patch instead. Then
it is the kick or the bars, not both.

## Only the bench can answer

- Whether the bigger patch still fits. Bench lines 32 and 43 to 46 come first.
- How loud BOHM's kick is at the mult, which sets the size knob.
- The real time from kick to voltage, on a scope with one probe on the mult and one
  on the Out jack.
