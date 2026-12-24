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

## Scenes on A–H, in every mode

The owner asked for this on 2026-12-23: "make the a-h buttons in the lower left
global, always on scene-launch buttons for the first 8 scenes including video
lane".

The eight buttons **A–H** in the lower left launch scenes 1–8, whatever mode or
view you are in, during a recording too. They work like the scene pads: press
once to launch at the next loop end, twice quickly for right away, and press a
dark one to stop everything at the end of its clips. A scene's video look comes
on with it.

They light green the same way the scene pads do: dim where there is a scene,
flashing dim while it waits to start, flashing bright while it plays, dark where
there is nothing.

What counts as a scene is the app's own rule, the one the app's scene launch
uses (owner: "maschine scene flags should be the same as overall system"): a row
is a scene when any lane has a clip on it, or when it holds a video look. So a
row with only a video look lights up and launches, and a lit button always does
something.

My choices, not ruled on: a double tap launches right away and a dark button
stops everything, because that is what the scene pads do. The scene's playing
light follows the lanes; for a row with only a video look, it follows the look.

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
- Hold **SHIFT** and hit a pad to edit that clip: the pads switch to STEP on
  that clip. Hold SHIFT and hit a dark pad to make a new, empty clip there
  (owner, 2026-12-24). See "Clips from the pads" below.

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

The owner approved this pad design on 2026-12-23 ("step pad design is fine").

The 16 pads are 16 steps of the lane's clip: the one you opened with
SHIFT+pad, or else the playing one, or else the lane's first note clip. The
keyboard's key still comes from the playing clip. Hit an empty step to put the current note on it. Tap
a step that has the note to take it off again. Turn the 4-D encoder to change
the current note; its name shows on the screen. Steps holding the current note
are bright, steps with other notes are dim, and empty steps are grey. While
the clip plays, the step under the playhead is white. The left and right arrow
buttons page through a clip longer than 16 steps.

**Hold a step to edit it.** The owner asked for a way to set a step's chance
and how often it plays from STEP, informed by the Launchpad. On the Launchpad
you hold SHIFT and tap a note. Here you hold the step pad, and it flashes
white. While you hold it, the right screen shows `STEP 5 C4` and two knobs:

- **knob 5, Chance**: how likely the note is to play, 5% per click. It starts
  from what the note plays at now: its own chance, or the clip's.
- **knob 6, Every**: play it every loop, every 2nd loop, up to every 8th.

Hold more than one step to change them all at once. A step you turned a knob
on keeps its note when you let go; a step you only tapped gives it up. Hitting
an empty step puts the note there straight away, so you can hold it and edit
it in one go.

The step colours follow the Launchpad: a note that plays every time is in the
lane's colour, **purple** has its own chance below 100%, **orange** follows the
clip's chance below 100%, and **red** plays only some loops. Where both apply,
red wins (my choice).

None of these marks is ever the lane's own colour. The owner asked for this
for orange on 2026-12-23 ("can we use a different shade of orange") and said
"yes" for red and purple on 2026-12-24:

- orange is light orange, or deep orange on a light orange or amber lane;
- red is pink on a red lane (the app's default lane 1);
- purple is magenta on a purple lane (the app's default lane 7), or on the two
  palette shades either side of purple.

The help pages (hold IDEAS) name the colour the lane really shows.

**Delete a clip's notes.** In STEP, hold SHIFT and press STOP. The left screen
asks **Delete clip?**, STOP flashes, and the right screen says
`SHIFT+STOP to delete`. Hold SHIFT and press STOP again, within 5 seconds, to
delete every note in the clip. Anything else you press means no. Elsewhere,
SHIFT+STOP just stops the transport.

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

DOOM is on the list like any other video module: the owner said yes to it
on 2026-12-23 ("yes to doom").

**Buttons.** The eight buttons above the screens do nothing in video mode.

## Scene mode

The 16 pads are scenes: a pad is green where there is a scene (a clip in any
lane, or a video look, as on A–H). Hit one to
launch the scene, the same way the app does (twice quickly for right away).
Hit a dark pad to stop everything at the end of its clips.

The screens, knobs and the eight lane buttons stay as they were in play mode,
so you can launch scenes and still play with the lane.

## Clips from the pads

The owner asked for these on 2026-12-24.

- **SHIFT+pad** (PAD MODE): on a clip, open it in STEP. On a dark pad, make a
  new, empty clip there. The pads stay on PAD MODE after a new clip (my
  reading: the owner asked for edit view only on a clip pad); SHIFT+pad again
  opens it.
- **SHIFT+STOP** (STEP): asks "Delete clip?", and a second SHIFT+STOP deletes
  the clip's notes (see STEP above).
- **SCENE+pad**: copy that clip, with its automation and audio, onto the app's
  clipboard. It is the same copy as the clip player's right-click **copy**
  (one shared function), so a clip copied on the Maschine pastes in the app,
  on the Launchpad and on the Push, and the other way round.
- **PATTERN+pad**: paste the clipboard's clip into that pad, as the
  right-click **paste** does. It replaces a clip that is already there.

SCENE and PATTERN work in every play view. While you hold either one, the pads
show the lane's clips, so you can see what you are copying or pasting onto,
and the button you hold is bright. With nothing copied, PATTERN+pad says
`Nothing to paste`; SCENE on a dark pad says `No clip to copy`.

## Help: hold IDEAS

The owner asked on 2026-12-24 for help pages "sort of like we have in Push2":
hold **IDEAS** and both screens show what every control does right now, in the
mode and view you are in. Turn the 4-D encoder clockwise for the next page; it
goes round. Anticlockwise goes back. Let go of IDEAS and the screens come back.

How the two screens are shared (my layout):

- Each screen describes the side of the panel it sits over. The **left** screen
  has CHANNEL, the arrow buttons, the transport (PLAY, REC, STOP, SHIFT) and
  A–H. The **right** screen has the pads, the buttons that pick what they do,
  SCENE and PATTERN, the 4-D encoder, and what the pad lights mean.
- Along the **top** of each screen, under the four buttons above it, is what
  each button does (the lanes, or "Record lane 3" while picking a lane).
- Along the **bottom**, over the knobs, is what the knobs turn.

While IDEAS is held, nothing else acts, so you can look without changing
anything; a pad you were already holding still lets go.

The pages are pictures the app draws and sends like a video frame, so they
need no new program on the Maschine. A test presses every button in every
mode and checks that the help lists exactly the ones that do something.

## Record

The owner's design, 2026-12-23. Since 2026-12-24 ("we should just enter Rec by
pressing rec, not shift+rec, and this enters one-off mode. if we shift+rec then
this puts us straight into overdub mode"):

- **REC** records a new clip once through.
- **SHIFT+REC** records a new clip as an overdub from the start. The right
  screen says `OVERDUB - PLAY A NOTE`, and while you pick a lane the right
  screen says `Overdub`.

- **Which lane.** From KEYBOARD or CHORDS, the take goes on the lane you are
  on. From anywhere else (PAD MODE, STEP, video or scene mode) the left screen
  says **Select a lane** and the eight buttons above the screens flash; press
  one to pick the lane. STEP was not in the owner's list; I treat it like PAD
  MODE because its pads don't play notes. REC again, or CHANNEL, gives
  up. The pads then become a keyboard (CHORDS stays CHORDS).
- **The new clip** goes in the lane's first empty clip slot. It is 16 steps
  long, in the key of the clip the lane is on. A lane with no empty slot says
  **Lane is full**.
- **Starting.** The take is armed and waits for a note. If the transport is
  stopped, the first note starts it from beat 1 and lands on step 1. If the
  transport is running, the new clip starts playing at once and the take
  starts on the step where you play your first note.
- **While you record**, the keys that the clip plays at that moment light
  white. This is my reading of the owner's "the currently playing note is
  highlighted".
- **One pass.** A REC take plays through the clip once, then stops
  recording, and the clip keeps playing.
- **Overdub.** Tap SHIFT during a take, with the transport running or not, to
  switch overdub on and off. An overdub keeps going round the loop. Switched
  off, it stops at the end of the loop.
- **REC** during a take, with SHIFT or without, ends it at once (my choice).
- Recording only adds notes. It never takes any away.

**The right screen** shows where the take is (`ARMED - PLAY A NOTE`,
`REC 5/16`, `OVERDUB 5/16`) and four knobs:

| knob | does |
|---|---|
| 5, Division | the clip's own speed (1/8 to 4x), like the clip player's clip division |
| 6, Length | the clip's length, one step per click |
| 7, Key | the key's root, one semitone per click |
| 8, x2 | turn right to double the clip (its notes are copied into the new half, like the clip player's x2); turn left to halve it |

The owner settled the x2 direction on 2026-12-23: "should be turn right to
double turn left to ha;ve" (halve). The left screen keeps the lane's module and its
four knobs.

REC flashes dim while a take is armed or you are picking a lane, is bright
while recording and flashes bright during an overdub. SHIFT is bright while
you hold it.

## Lights at a glance

| light | means |
|---|---|
| CHANNEL, bright | the Maschine is connected and following the rack |
| a pad, dim | there is something there |
| a pad, flashing dim | it is waiting to start |
| a pad, flashing bright | it is playing |
| a pad, red | recording (PAD MODE), or the key root (KEYBOARD) |
| a pad, white | you are holding it, the playhead (STEP), or a note the take's clip plays now (record) |
| a pad, flashing white | a step you are holding to edit (STEP) |
| REC | flashing dim: armed or picking a lane; bright: recording; flashing bright: overdub |
| STOP, flashing bright | "Delete clip?" is waiting for a second SHIFT+STOP |
| IDEAS | dim: help is there; bright: you are holding it |
| SCENE, PATTERN | dim in play mode: copy and paste are there; bright: you are holding it |
| purple pads | video looks |
| green pads | scenes |
| A–H, green | scenes 1–8, in every mode; lit the same way as the scene pads |

## What the Maschine Control module shows

Connect, a line naming the mode, the pad view and the lane, and a small copy
of each screen. There is nothing to assign: knobs are no longer assigned by
hand and screens are no longer pointed at a module (owner ruling, 2026-12-23).

## Not settled yet

- "Delete the contents of the clip": I read this as deleting the clip's notes
  and keeping the clip, because the owner wrote "delete the contents". The
  warning still says "Delete clip?" as the owner wrote it. If the clip itself
  should go, that is a one-line change.
- After SHIFT+pad makes a new clip, the pads stay on PAD MODE (my reading).
- The help layout and wording are mine.

- More ways to set a new clip's length (the owner: "we'll worry about making
  that more customizable next"). The key knob moves the root only, not the
  scale.
- How the flashing lights look on the panel: not seen on the device yet.
- Knob and pad feel on the device (see the daemon's README).
