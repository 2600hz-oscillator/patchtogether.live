# Playing the rack from a Maschine+

With the Maschine Control module connected, the Maschine+ follows the rack.
You don't assign anything: the knobs, pads and screens show whatever lane or
video module you are on.

The design is the owner's (2026-12-23), with ten follow-up rulings the same
day. Where this page says "my choice", the agent that built it picked it and
the owner has not ruled on it yet. The code is
`packages/web/src/lib/control/maschine/maschine-modes.ts`; if this page and
the code disagree, the code wins and this page gets fixed.

## Three modes

Press **CHANNEL** to go from one mode to the next:

**play** → **video** → **scene** → back to **play**.

The Maschine starts in play mode. Each time the mode changes, its name shows
big on both screens for 2 seconds. The Maschine Control module shows the same
thing: a line with the mode, the pad view and the lane (for example
"Play · Keyboard · Lane 2"), and a small copy of each screen.

**PLAY** starts the transport and **STOP** stops it, in every mode. PLAY is lit
bright while the transport runs.

## Play mode

The eight buttons above the screens pick clip lanes 1 to 8. Lane 1 is picked
when you connect. The picked lane's button is bright, lanes with modules in
them are dim, and empty lanes are dark.

**Screens.** The left screen shows the lane's bottom module and the right
screen the one above it. Each shows the module's name in the lane's colour and
its four most important controls as dials with their values (the same order
the Push uses). A video module shows its live picture, with its controls along
the bottom. An empty spot says `LANE n`.

**Knobs.** The four knobs under each screen turn the four controls shown above
them.

**4-D encoder.** Tilt it left or right to move up and down the lane's stack of
modules. Tilt it up or down to page through both modules' controls, four at a
time. The arrows light where there is somewhere to go.

**Pads.** Four views, picked with the buttons next to the pads:

### PAD MODE: launch clips

The pads are the lane's first 16 clips: the top-left pad is clip 1, then left
to right and down a row. Pads with a clip are lit in the lane's colour. A clip
waiting to start flashes dim, the playing clip flashes bright, and a clip
being recorded is red.

- Hit a pad to launch its clip. It starts the way a launch in the app does: at
  the end of the longest playing clip, or at once if nothing is playing.
- Hit it twice quickly to launch it right away.
- Hit a dark pad to stop the lane at the end of its clip.

### KEYBOARD: play notes

The 16 pads are 16 notes in a row, one semitone apart, on the picked lane. The
bottom-left pad is C4, and the notes rise left to right, then up a row, to
D#5.

- The lane's key root is red, other notes in the key are bright yellow, and
  notes outside it are dim yellow. The key comes from the lane's clip; a lane
  with no key set uses C major.
- A pad you are holding is white.
- Turn the 4-D encoder to move the whole keyboard up or down one semitone per
  click. The new range shows on the right screen for 2 seconds. Push the
  encoder to go back to C4.
- On a mono instrument, a held note takes over from the playing clip.

The notes sound with the transport stopped, too.

### CHORDS: play chords

Each pad plays a chord in the lane's key. The lower eight pads are the key's
triads from I up to the I an octave higher; the upper eight are the same
degrees as sevenths. The tonic pads are red, the other triads yellow and the
sevenths orange. Turn the 4-D encoder to move the chords an octave. A key that
doesn't have seven notes builds the chords on major.

On a mono instrument the chord pads act like the keyboard.

### STEP: edit a clip

My choice; the owner asked for a first version to change later.

The 16 pads are 16 steps of the lane's clip (the playing one, or else the
lane's first note clip). Hit a pad to put the current note on that step, or
take it off again. Turn the 4-D encoder to change the current note; its name
shows on the screen. Steps holding the current note are bright, steps with
other notes are dim, and empty steps are grey. While the clip plays, the step
under the playhead is white. The left and right arrow buttons page through a
clip longer than 16 steps.

## Video mode

**Pads.** The pads are the clip player's video looks: a pad with a saved look
is purple. Hit it to change to that look the way the app does; hit it twice
quickly to change at once. The playing look flashes bright.

**Screens.** The left screen shows a video module's live picture, filling the
screen. It starts on the main video output. Turn the 4-D encoder (or tilt it
left and right) to step through the video modules in the purple video area,
top row first, left to right. Push the encoder to go back to the main output.
The right screen shows that module's controls, all eight knobs in two rows.
Tilt the encoder up or down to page through more of them, eight at a time.

DOOM is never put on a screen. My choice: showing it would change how it
draws, and DOOM is changed only with the owner's say-so.

**Buttons.** The eight buttons above the screens do nothing in video mode.

## Scene mode

The 16 pads are scenes: a pad is green where that scene has clips. Hit one to
launch the scene, the same way the app does (twice quickly for right away).
Hit a dark pad to stop everything at the end of its clips.

The screens, knobs and the eight lane buttons stay as they were in play mode,
so you can launch scenes and still play with the lane.

## Lights at a glance

| light | means |
|---|---|
| CHANNEL, bright | the Maschine is connected and following the rack |
| a pad, dim | there is something there |
| a pad, flashing dim | it is waiting to start |
| a pad, flashing bright | it is playing |
| a pad, red | recording (PAD MODE), or the key root (KEYBOARD) |
| a pad, white | you are holding it, or the playhead (STEP) |
| purple pads | video looks |
| green pads | scenes |

## What the Maschine Control module shows

Connect, a line naming the mode, the pad view and the lane, and a small copy
of each screen. There is nothing to assign: knobs are no longer assigned by
hand and screens are no longer pointed at a module (owner ruling, 2026-12-23).

## Not settled yet

- How STEP should work for good.
- How the flashing lights look on the panel: not seen on the device yet.
- Knob and pad feel on the device (see the daemon's README).
