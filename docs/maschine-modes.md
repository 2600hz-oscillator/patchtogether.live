# Playing the rack from a Maschine+

With the Maschine Control module connected, the Maschine+ follows the rack.
You don't assign anything: the knobs, pads and screens show whatever lane or
video module you are on.

The guide for players is in the app: right-click the Maschine Control module
and pick **Docs** (`/docs/modules/maschineControl`). Its panel pictures and
control lists come from the modes themselves, run on a sample rack
(`packages/web/src/lib/docs/maschine-docs-rig.ts`). This page is the design
record: who decided what, and what is still open.

The design is the owner's (2026-12-23), with ten follow-up rulings the same
day, more requests on 2026-12-24, and a usability review the owner accepted
in full on 2026-12-24 ("i accept all your suggestions"). What that review
changed, and why, is in
[reviews/2026-12-24-maschine-usability-review.md](reviews/2026-12-24-maschine-usability-review.md).
On 2026-12-26 the owner ruled on what was still open from it: see
[Rulings of 2026-12-26](#rulings-of-2026-12-26). Where this page says "my
choice", the agent that built it picked it and the owner has not ruled on it
yet. The code is
`packages/web/src/lib/control/maschine/maschine-modes.ts`; if this page and
the code disagree, the code wins and this page gets fixed.

## Three modes

Press **CHANNEL** to go from one mode to the next:

**play** → **video** → **scene** → back to **play**.

Hold **SHIFT** and press CHANNEL to go back one. The Maschine starts in play
mode. Each time the mode changes, its name shows big on both screens for 2
seconds. The Maschine Control module shows the same thing: a line with the
mode, the pad view and the lane (for example "Play · Keyboard · Lane 2"), and
a small copy of each screen.

## The transport, in every mode

- **PLAY** starts the clock, and stops it if it is running. It is bright while
  the clock runs.
- **STOP** stops the clock.
- **RESTART** takes every lane back to the start of its clip. If the clock is
  stopped, it starts it too.
- **TEMPO** held, then turn the 4-D encoder: the tempo, 1 BPM a click, or 0.1
  with SHIFT held too. The left screen shows it while you hold TEMPO.
- **TAP**: tap it in time, three times or more, to set the tempo. One or two
  taps change nothing. It averages the last five taps; a gap over 2 seconds starts the count again.

The tempo is the rack's clock (TIMELORDE's BPM, 10 to 300). With no clock in
the rack, TEMPO and TAP say `No clock`.

## LOCK: the stage lock

Press **LOCK** before a show. It is bright while the Maschine is locked and dim
while it is not, and the Maschine Control module's line ends in "Locked".

While it is locked, these do nothing and the screens say `Locked` and
`SHIFT+LOCK: unlock`:

- REC, TAP, TEMPO, and SHIFT tapped to switch overdub;
- every clip edit: SHIFT and pads 1 to 12, DUPLICATE, SCENE and PATTERN with a
  pad, SELECT with a dark pad, the steps in STEP, and a take's knobs 5 to 8;
- everything that stops the music: STOP, RESTART, PLAY while the clock runs, a
  dark pad or the playing pad in PAD MODE, and a dark pad in scene mode.

Everything else works: launching clips, scenes and looks, playing notes, the
knobs, VOLUME, MUTE and SOLO, the lane buttons, modes and views, FIXED VEL, NOTE
REPEAT and the help. PLAY can start a stopped clock.

**SHIFT+LOCK** unlocks. LOCK alone never does, so a stray press cannot (my
choice, over holding LOCK for a second). A take that is under way when you lock
goes on, and an overdub keeps going round until you unlock. The lock stays on
when the cable is pulled and put back, when the Maschine's program restarts, when
the computer sleeps and when you press Connect again, so a loose cable on stage
cannot unlock the rack. Disconnect, another tab taking over, or reloading the
page starts unlocked (my choice).

## Scenes on A–H, in every mode

The owner asked for this on 2026-12-23: "make the a-h buttons in the lower left
global, always on scene-launch buttons for the first 8 scenes including video
lane".

The eight buttons **A–H** in the lower left launch scenes 1–8, whatever mode or
view you are in, during a recording too. They work like the scene pads: press
once to launch at the next loop end, twice quickly for right away. A dark one
does nothing. A scene's video look comes on with it.

They light green the same way the scene pads do: dim where there is a scene,
flashing while it waits to start, steady bright while it plays, dark where
there is nothing.

What counts as a scene is the app's own rule, the one the app's scene launch
uses (owner: "maschine scene flags should be the same as overall system"): a row
is a scene when any lane has a clip on it, or when it holds a video look. So a
row with only a video look lights up and launches, and a lit button always does
something.

A scene shows as playing only while every playing lane is on its row; for a row
with only a video look, the light follows the look.

## Play mode

The eight buttons above the screens pick clip lanes 1 to 8. Lane 1 is picked
when you connect. The picked lane's button is bright, lanes with modules in
them are dim, and empty lanes are dark.

**Mute and solo.** Hold **MUTE** and press a lane button to mute that lane, or
to hear it again. Hold **SOLO** and press a lane button to hear only that lane;
do it again on the same lane to hear them all. While you hold either one, the
lane buttons show which lanes you can hear (bright) and which you can't (dim).

These are the MUTE and SOLO of that lane's channel on the rack's mixer, in every
mode (owner, 2026-12-27; before that they set the clip player's lane mutes).
Lane 2 is channel 2. So the mixer on the screen shows them, and:

- A muted lane is out of the master and out of a POST send. A PRE send still
  carries it, so its reverb can ring on.
- SOLO changes only what the master hears. The other lanes still feed the sends.
- SOLO leaves the mutes alone. A lane that is both muted and soloed stays
  silent, and the screen says `Lane 2 solo, but muted`.
- SOLO here is always one lane (my choice): it ends any other solo, also one set
  on the screen. On the mixer you can solo several.
- With no mixer in the rack the screen says `No mixer`.

The clip player's own lane mutes are still there, on its Play tab (**M**). No
button on the Maschine sets them. A lane muted that way shows as one you can't
hear, and taking its channel's MUTE off says `Muted in Clip Player`.

**Screens.** The left screen shows the lane's bottom module and the right
screen the one above it. Each shows the module's name in the lane's colour and
its four most important controls as dials with their values (the same order
the Push uses). A video module shows its live picture, with its controls along
the bottom. Every title starts with the lane: `LANE 2 FILTER`, `LANE 2 MUTED
FILTER` when you can't hear it (it is muted, or another lane is soloed), and `LANE 2` where there is no module. A title is at
most 24 letters, so a long module name loses its end.

**Knobs.** The four knobs under each screen turn the four controls shown above
them. Touch a knob and its name and value show big on its screen. Hold SHIFT
while you turn for a fine turn, a fifth of the usual step.

**Volume.** Hold **VOLUME** and turn the 4-D encoder to turn the picked lane's
volume on the rack's mixer. While you hold VOLUME, the eight knobs are the
eight lanes' volumes, and the screens say `VOLUME LANES 1-4` and `5-8`. With no
mixer in the rack, there is nothing to turn.

**4-D encoder.** Tilt it left or right to move up and down the lane's stack of
modules. Tilt it up or down to page through both modules' controls, four at a
time. The arrows light where there is somewhere to go.

**Pads.** Four views, picked with the buttons next to the pads:

### PAD MODE: launch clips

The pads are the lane's first 16 clips: the top-left pad is clip 1, then left
to right and down a row. Pads with a clip are dim in the lane's colour. A clip
waiting to start flashes, the playing clip is steady bright, and a clip being
recorded is red (pink on a red lane, so it never looks like the lane's own
clips).

- Hit a pad to launch its clip. It starts the way a launch in the app does: at
  the end of the longest playing clip, or at once if nothing is playing.
- Hit it twice quickly to launch it right away.
- Hit the playing pad, or a dark one, to stop the lane at the end of its clip. Hit
  the playing pad again to take the stop back.

To edit, copy or make clips from the pads, see "Clips from the pads" below.

### KEYBOARD: play notes

The 16 pads are 16 notes in a row, one semitone apart, on the picked lane. The
bottom-left pad is C4, and the notes rise left to right, then up a row, to
D#5.

- The lane's key root is cyan, other notes in the key are green, and notes
  outside it are dim grey, as on the Launchpad and the Push (owner, 2026-12-26:
  "adopt push coloring"). On a cyan lane the root is light blue, and on a green
  lane the key is lime, so no key looks like the lane's own clips. The key comes from the lane's clip; a lane
  with no key set uses C major.
- A pad you are holding is white.
- Turn the 4-D encoder to move the whole keyboard up or down one semitone per
  click. The new range shows on the right screen for 2 seconds. Push the
  encoder to go back to C4. SHIFT and pads 13 to 16 do the same: a semitone
  down or up, an octave down or up.
- On a mono instrument, a held note takes over from the playing clip.
- **FIXED VEL** on (it is bright): every pad plays at velocity 100, however
  hard you hit it. Press it again for off.
- **NOTE REPEAT**: hold it and hold pads, and the notes play again and again
  in time with the clock. Turn the 4-D encoder while you hold NOTE REPEAT to
  pick how fast: 1/4, 1/8, 1/8T, 1/16 (the start), 1/16T or 1/32. With no clock
  in the rack it uses 120 BPM. NOTE REPEAT is lit only in KEYBOARD and CHORDS.

The notes sound with the transport stopped, too.

### CHORDS: play chords

Each pad plays a chord in the lane's key. The lower eight pads are the key's
triads from I up to the I an octave higher; the upper eight are the same
degrees as sevenths. The pads on the key's root are cyan, the other triads green
and the other sevenths dim green (my choice). Turn the 4-D encoder, or SHIFT and pad 15 or 16, to move the
chords an octave. A key that doesn't have seven notes builds the chords on
major. FIXED VEL and NOTE REPEAT work here too.

On a mono instrument the chord pads act like the keyboard.

### STEP: edit a clip

The owner approved this pad design on 2026-12-23 ("step pad design is fine").

The 16 pads are 16 steps of the lane's clip: the one you opened with
SELECT+pad, or else the playing one, or else the lane's first note clip. The
keyboard's key still comes from the playing clip. Hit an empty step to put the
current note on it. Tap a step that has the note to take it off again. Turn
the 4-D encoder to change the current note: its name shows on the screen and
you hear it (not during a recording). SHIFT and pads 13 to 16 move it a
semitone or an octave the same way.

Steps holding the current note are lit in its mark's colour, steps with other
notes are grey, and empty steps are dim grey. While the clip plays, the step
under the playhead is white. The left and right arrow buttons page through a
clip longer than 16 steps.

**Hold a step to edit it.** The owner asked for a way to set a step's chance
and how often it plays from STEP, informed by the Launchpad. On the Launchpad
you hold SHIFT and tap a note. Here you hold the step pad, and it flashes
white. While you hold it, the right screen shows `LANE 1 STEP 5 C4` and four
knobs:

- **knob 5, Chance**: how likely the note is to play, 5% per click. It starts
  from what the note plays at now: its own chance, or the clip's.
- **knob 6, Every**: play it every loop, every 2nd loop, up to every 8th.
- **knob 7, Velocity**: how hard the note plays, 1 to 127, 2 per click.
- **knob 8, Length**: how many steps the note lasts, one per click, from one
  step up to the end of the clip.

Hold more than one step to change them all at once. A step you turned a knob
on keeps its note when you let go; a step you only tapped gives it up. Hitting
an empty step puts the note there straight away, so you can hold it and edit
it in one go.

The step colours follow the Launchpad: a note that plays every time is in the
lane's colour, **purple** has its own chance below 100%, **orange** follows the
clip's chance below 100%, and **red** plays only some loops. Where both apply,
red wins. The marks for "only sometimes" (purple, orange, red) are
dim, and a note that always plays is bright, so the marks differ in brightness
as well as colour.

None of these marks is ever the lane's own colour. The owner asked for this
for orange on 2026-12-23 ("can we use a different shade of orange") and said
"yes" for red and purple on 2026-12-24:

- orange is light orange, or deep orange on a light orange or amber lane;
- red is pink on a red lane (the app's default lane 1);
- purple is magenta on a purple lane (the app's default lane 7), or on the two
  palette shades either side of purple.

The help pages (IDEAS) name the colour the lane really shows.

**Delete a clip.** In STEP, hold SHIFT and press STOP. The left screen
asks **Delete clip?**, STOP flashes, and the right screen says
`SHIFT+STOP to delete`. Hold SHIFT and press STOP again, within 5 seconds, to
take the clip off its pad. Anything else you press means no. The Maschine then
goes to PAD MODE, where the pad is dark, and the screens say `Clip 3 deleted` and
`SHIFT+PAD 1: undo` (going to PAD MODE is my choice). SHIFT and pad 9 is the one
that deletes only the notes. Elsewhere, SHIFT+STOP just stops the transport.

## Video mode

**Pads.** The pads are the clip player's video looks: a pad with a saved look
is purple. Hit it to change to that look the way the app does; hit it twice
quickly to change at once. A look waiting to come on flashes; the one showing
is steady bright.

**Screens.** The left screen shows a video module's live picture, filling the
screen. It starts on the main video output. Turn the 4-D encoder (or tilt it
left and right) to step through the video modules in the purple video area,
top row first, left to right. Push the encoder to go back to the main output.
The right screen shows that module's controls, all eight knobs in two rows.
Tilt the encoder up or down to page through more of them, eight at a time.

**Buttons.** The eight buttons above the screens pick video modules 1 to 8,
in the same order. The one on the screen is bright, the others there are dim,
and a button with no module is dark.

DOOM is on the list like any other video module: the owner said yes to it
on 2026-12-23 ("yes to doom").

## Scene mode

The 16 pads are scenes: a pad is green where there is a scene (a clip in any
lane, or a video look, as on A–H). Hit one to
launch the scene, the same way the app does (twice quickly for right away).
Hit a dark pad to stop everything at the end of its clips: the screen says
`Stop all at loop end`, and the playing scene flashes until it happens.

The screens' titles begin with SCENES, in green: `SCENES LANE 1 FILTER`. The
knobs and the eight lane buttons stay as they were in play mode, so you can launch
scenes and still play with the lane.

## Design

Design is for building the rack without going back to the computer. You can add a
module, move it, take it out, and patch cables, all from the Maschine.

The design it was built from is in
`evidence/active/2026-12-26-maschine-design-mode/`.

Press **PLUG-IN** to open it. It opens on the lane or the video module you were
on, and PLUG-IN again takes you back there. CHANNEL leaves too, on to the next
mode. The clock, the scenes, MUTE, SOLO, VOLUME, TEMPO and REC work as they always
do, so you can build while the music plays.

Looking around never changes anything. No pad, knob or turn of the encoder edits
the rack. An edit is made by one button, and the word above that button says what
it will do.

### The screens

**Rack** is where you start. The left screen lists what is in one place, with a
lane's first module at the bottom. The right screen says where the signal goes,
read from the cables that are there. Knob 1 or a pad picks the place, the encoder
or knob 2 picks the module, and knob 8 shows more about it.

| Pad | Place |
| --- | --- |
| 1 to 8 | the lanes |
| 9 | the video area |
| 10 (and MIXER) | the mixer |
| 11 | Synesthesia |
| 12 | Recorderbox |
| 13, 14 | sends 1 and 2 |
| 15 | the clip player |
| 16 | Output 1 |

**Add** is a list of what you can put in the place you were looking at. **Move**
shows the lane with your module sliding up and down it. **Review** shows the rack
as it is on the left and as it would be on the right. The **Matrix** is for
cables: one module's outputs on the left, another's inputs on the right.
**Cables** lists what a module is already connected to.

### Adding

Press button 5 or BROWSER. The encoder goes through the list, knobs 1 and 2 pick
another family or group, and Recent has what you added lately. In a lane, the
module goes on the end; knob 4 puts it between two others instead. Press button 8
or push the encoder to add it.

A lane patches a new module in for you. The video area does not: the module is
placed, the screen says `Placed, not on air`, and Patch out is how you get it on
screen.

`Setup in app` beside a name means the module does nothing until you have been to
the computer: to pick a file, or to let the browser use a camera, a microphone or
MIDI. The left screen says which. You can still add it.

### Moving

Press button 6 and turn. The right screen shows the signal path as it would be.
Button 8 puts the module there. You can move a module within its lane, not to
another lane.

### Taking a module out

Press ERASE. It always asks first. Button 6 takes the module out and button 1
keeps it. Pressing ERASE again does not answer the question.

### Patching

**Patch out** (button 8, or push the encoder) starts from the module's outputs and
**Patch in** (button 7) from its inputs. The other side opens on a module it is
already connected to, or the next one in the lane. If there is neither, you are
asked to pick one.

Each pad is where one output meets one input. The rows are outputs, the columns
inputs. Press a pad to pick it, then press button 8.

| The pad is | It means | Button 8 |
| --- | --- | --- |
| dark | these two don't go together, and the screen says why | does nothing |
| dim white | nothing is connected here | Connect |
| dim, in a cable's colour | free, and that output's other cables stay | Connect |
| bright, in a cable's colour | connected; button 7 unplugs it | does nothing |
| orange | the input has a cable already | Review, then button 6 to replace it |

The encoder steps through the inputs, and pushing it up or down steps through the
outputs. The arrow buttons turn a page of inputs, or of outputs with SHIFT.

- Knobs 3 and 7 are **Group**. They leave only some of the jacks: the connected
  ones, one kind of signal, or a named part of the module, like `Envelopes` on
  Tidy VCO or `Aux Sends` on the mixer. The names are the ones on the back of the
  module on screen.
- **From** and **To** pick another module. BROWSER there adds a new one and brings
  you back.
- **Swap** turns the pair around.
- **Cables** lists what is connected. **Show pair** takes you to that cable.
- When one end is stereo and the other is not, button 8 says `Choose` and you pick
  Left, Right or Both.
- **Legs** shows left and right as separate jacks. Unplug still takes out both
  sides.
- A cable the lane made stays out once you unplug it, until you change the lane.

### When it asks, and when it says no

If an edit would cost you something, button 8 says `Review`. That is when it takes
out a cable you made, stops something being heard, changes what is on an output,
or may feed back. Read it, then press button 6.

The Maschine says an edit is done only after it is done. If it can't be, it says
why, and the rack stays as it was:

| It says | Why |
| --- | --- |
| `Wait for the screens` | You pressed before the screens had caught up. The button is dark until they have. Press again. |
| `It changed: look`, `The rack changed` | Somebody in the room changed the rack after your screen was drawn. Read it again. |
| `The lane changed` | The same, for a move, or for a place you chose between two modules. |
| `It has gone` | Somebody took that module or cable out. |
| `Stop recording first` | This TWOTRACKS is recording, and taking it out would lose the take. |
| `Someone is recording` | Somebody else in the room is recording on it. They have to stop. |
| `You are watching` | You are in the room to watch, so you can't edit. |
| `Video area full` | There is no free space there. |
| `Limit reached`, `Already in the rack` | The rack can't have another of these. |
| `Can't be removed` | It is one of the rack's own devices, like the mixer. |
| `It runs the Maschine` | Take out this module and the Maschine stops working. |

In a shared room everyone who can edit can use Design, not only the first person
in. Only Clear, Load, Quickload and Import belong to the first person, and Design
has none of those.

A take has to end before Design opens (`Finish take first`). LOCK keeps it closed.
Turning LOCK on, pulling the cable or opening another rack closes it, and an edit
you had not confirmed is dropped.

DOOM can't be added from here, or CADILLAC.

### Undo

SHIFT with pad 1 is undo, and with pad 2 redo. They are the same undo and redo as
on the computer, one step for each edit. If you are in the middle of an edit, they
just drop it.

While SHIFT is down the screens say what each of them would do, like
`Undo remove Filter`. If the last edit was not made in Design, the first press
says `Press again to undo` and the second one does it. It might be a clip, or a
knob you turned on the computer. Only your own edits are there, never somebody
else's.

## Clips from the pads

The owner asked for copy, paste, edit and new clip on 2026-12-24, and the
review moved some of them to the buttons that are printed for them.

- **SELECT+pad**: on a clip, open it in STEP. On a dark pad, make a new, empty
  clip there and open that.
- **DUPLICATE**: hold it, hit a clip, then hit another pad: the clip is copied
  there. Keep holding and hit more pads for more copies. The clip you are
  copying flashes white. It goes through the app's clipboard, so it is the
  same copy as the clip player's right-click **copy** and **paste**.
- **SCENE+pad**: copy that clip, with its automation and audio, onto the app's
  clipboard. It is the same copy as the clip player's right-click **copy**
  (one shared function), so a clip copied on the Maschine pastes in the app,
  on the Launchpad and on the Push, and the other way round.
- **PATTERN+pad**: paste the clipboard's clip into that pad, as the
  right-click **paste** does. It replaces a clip that is already there. While
  you hold PATTERN, the screens say what is on the clipboard, for example
  `Paste clip 3 lane 1` on the left and `16 steps, 4 notes` on the right, or
  `Nothing to paste`.
- **SHIFT+STOP** (STEP): asks "Delete clip?", and a second SHIFT+STOP takes
  the clip off its pad (see STEP above).

SELECT, DUPLICATE, SCENE and PATTERN work in every play view. While you hold
one, the pads show the lane's clips, so you can see what you are picking, and
the button you hold is bright.

## SHIFT and a pad: what is printed above it

Hold SHIFT and hit a pad to do what is printed above that pad. Maschine
numbers the pads 1 to 16 from the bottom left. Undo and Redo work in every mode.
Pads 7 to 12 edit a clip, so they work only in PAD MODE and STEP; anywhere else
the screen says `Not used here`. Pads 13 to 16 need keys, chords or a step's note
to move.

| pad | printed | does |
|---|---|---|
| 1 | Undo | undo the last clip edit, the clip player's own undo |
| 2 | Redo | redo it |
| 3, 4 | Step undo, Step redo | not used: each edit is its own undo step already |
| 5, 6 | Quantize, Quantize 50% | not used: notes here sit on steps already |
| 7 | Nudge < | move every note of the clip a step earlier (the first goes to the end) |
| 8 | Nudge > | move every note a step later (the last goes to the start) |
| 9 | Clear | delete the clip's notes, at once (undo brings them back) |
| 10 | Clear auto | delete the clip's automation, and keep its notes |
| 11 | Copy | copy the clip onto the app's clipboard |
| 12 | Paste | paste the clipboard into the clip |
| 13, 14 | Semitone -, + | move the keyboard, or STEP's note, a semitone |
| 15, 16 | Octave -, + | move the keyboard, the chords, or STEP's note, an octave |

"The clip" is STEP's clip: the one you opened with SELECT+pad, or else the
playing one, or else the lane's first note clip. A clip you opened is forgotten
when you leave STEP. While you hold SHIFT, the left screen names the clip
(`SHIFT: CLIP 3`) and the pads that would delete something light red: Clear, Clear
auto and, with something to paste, Paste (pink on a red lane). The screens then say
what happened (`Undone`, `Clip 3 cleared`, `Nothing to paste`). Each press is one
undo step; turning a knob on a held step is one step for the whole turn.

## Record

The owner's design, 2026-12-23, with the owner's change on 2026-12-24 ("we
should just enter Rec by pressing rec, not shift+rec, and this enters one-off
mode. if we shift+rec then this puts us straight into overdub mode"), and the
review's: REC arms the lane straight away. Since 2026-12-26 arming leaves the
lane playing what it plays.

- **REC** records a new clip once through.
- **SHIFT+REC** records a new clip as an overdub from the start. The right
  screen says `OVERDUB LANE 1 PLAY NOTE`.
- **Which lane.** The take goes on the lane on the screens, from any mode or
  view. The Maschine goes to play mode and the pads become a keyboard (CHORDS
  stays CHORDS). Before you play the first note, the eight lane buttons flash:
  press one to move the take to that lane. The empty clip it was waiting in
  goes away. Pressing the take's own lane says `Recording here`.
- **The new clip** goes in the lane's first empty clip slot. It is 16 steps
  long, in the key of the clip the lane is on. A lane with no empty slot says
  **Lane is full**.
- **Starting.** The take is armed and waits for a note. If the transport is
  stopped, the first note starts it from beat 1 and lands on step 1. If the
  transport is running, the lane goes on playing its clip until your first note;
  then the new clip takes over from its top, with that note on step 1. The clip
  starts when you play, so it is not lined up with the other lanes' beat.
- **While you record**, the keys that the clip plays at that moment light
  white.
- **One pass.** A REC take plays through the clip once, then stops
  recording, and the clip keeps playing.
- **Overdub.** Tap SHIFT during a take, with the transport running or not, to
  switch overdub on and off. An overdub keeps going round the loop. Switched
  off, it stops at the end of the loop.
- **REC** during a take, with SHIFT or without, ends it at once.
- **Nothing played.** A take that ends with no notes in it takes its empty clip
  away.
- Recording only adds notes. It never takes any away.

**The right screen** shows where the take is (`ARMED LANE 1 PLAY A
NOTE`, `REC LANE 1 5/16`, `OVERDUB LANE 1 5/16`) and four knobs:

| knob | does |
|---|---|
| 5, Division | the clip's own speed (1/8 to 4x), like the clip player's clip division |
| 6, Length | the clip's length, one step per click |
| 7, Key | the key's root, one semitone per click |
| 8, x2 | turn right to double the clip (its notes are copied into the new half, like the clip player's x2); turn left to halve it |

The owner settled the x2 direction on 2026-12-23: "should be turn right to
double turn left to ha;ve" (halve). The left screen keeps the lane's module and its
four knobs.

REC flashes dim while a take is armed, is bright while recording and flashes
bright during an overdub. SHIFT is bright while you hold it.

## Help: IDEAS

The owner asked on 2026-12-24 for help pages "sort of like we have in Push2":
both screens show what every control does right now, in the mode and view you
are in.

- **Tap IDEAS** and the help stays up. Tap it again to close it.
- **Hold IDEAS** and the help is up while you hold it, and goes when you let
  go.
- Turn the 4-D encoder for the next page; it goes round. Anticlockwise goes
  back.
- The header says how to close it: `IDEAS: close`.
- **STOP** always stops the clock, with the help up too (unless the Maschine is
  locked).
- While the help is up, nothing else you press acts. Instead, a press shows what
  that control does: the help turns to the page with its line and lights that
  line, and the button goes bright. A button that does nothing here says so
  across the top, for example `MIXER does nothing here`. With SHIFT held,
  a pad names its own function: `SHIFT + pad 9: Clear`.
- Every button that does something in this mode is lit dim while the help is
  up; the ones that are dark do nothing here.

How the two screens are shared (my layout):

- Each screen describes the side of the panel it sits over. The **left** screen
  has CHANNEL, the arrow buttons, the transport (PLAY, STOP, RESTART, REC, TEMPO,
  TAP, VOLUME) and A–H. The **right** screen has the pads, the buttons that
  pick what they do, SELECT, DUPLICATE, SCENE, PATTERN, MUTE, SOLO, SHIFT and a
  pad, the 4-D encoder, and what the pad lights mean.
- Along the **top** of each screen, under the four buttons above it, is what
  each button does (the lanes, the video modules, or "Record lane 3" while a
  take waits).
- Along the **bottom**, over the knobs, is what the knobs turn.

The pages are pictures the app draws and sends like a video frame, so they
need no new program on the Maschine. A test presses every button, alone and
with every button you hold (SHIFT, SELECT, MUTE, TEMPO and the rest), in every
mode, and checks that the help lists exactly the ones that do something.

## Lights at a glance

| light | means |
|---|---|
| CHANNEL, bright | the Maschine is connected and following the rack |
| a pad, dim | there is something there |
| a pad, flashing | it is waiting to start (or, for a scene after a stop-all, to stop) |
| a pad, steady bright | it is playing |
| a pad, red | recording, or a pad that would delete something while SHIFT is held (pink on a red lane) |
| a pad, cyan or green | the key's root, or a note in the key (KEYBOARD, CHORDS) |
| a pad, white | you are holding it, the playhead (STEP), or a note the take's clip plays now (record) |
| a pad, flashing white | a step you are holding to edit (STEP), or the clip DUPLICATE is copying |
| a step, grey | another note is there (STEP); dim grey: nothing there |
| a lane button | bright: the picked lane; dim: a lane with modules; flashing: a take waits, press to move it there |
| a lane button, MUTE or SOLO held | bright: you hear it; dim: you don't |
| REC | flashing dim: armed; bright: recording; flashing bright: overdub |
| STOP, flashing bright | "Delete clip?" is waiting for a second SHIFT+STOP |
| IDEAS | dim: help is there; bright: help is up |
| SELECT, DUPLICATE, SCENE, PATTERN | dim in play mode: they are there; bright: you are holding it |
| MUTE, SOLO, TEMPO, VOLUME | dim: they are there; bright: you are holding it |
| RESTART, TAP | dim: they are there |
| LOCK | bright: locked; dim: not |
| FIXED VEL | bright: on |
| NOTE REPEAT | dim in KEYBOARD and CHORDS; bright: you are holding it |
| purple pads | video looks |
| green pads | scenes |
| A–H, green | scenes 1–8, in every mode; lit the same way as the scene pads |

## Buttons that do nothing

NOTES, SWING, EVENTS, VARIATION, PITCH, MOD, PERFORM, FOLLOW, MACRO, SETTINGS,
SAMPLING, FILE and AUTO, and SHIFT with pads 3 to 6. They stay dark, and the
help says so if you press one. MIXER, BROWSER and ERASE do something only in
Design.

## What the Maschine Control module shows

Connect, a line naming the mode, the pad view and the lane, and a small copy
of each screen. There is nothing to assign: knobs are no longer assigned by
hand and screens are no longer pointed at a module (owner ruling, 2026-12-23).

## Rulings of 2026-12-26

The owner ruled on the review's items 26 to 32, two of its larger decisions and
the sixteen choices that were open. The review has the reasons; this is what was
decided.

**The review's items**, all accepted:

- 26: REC arms without changing what the lane plays; the take's clip takes over
  on the first note; a take with no notes removes its empty clip.
- 27: SHIFT held in PAD MODE or STEP names the clip and lights the pads that
  destroy something red; the picked clip is forgotten on leaving STEP.
- 28: STOP always acts, the help says how to close it, and in the help SHIFT+pad
  names that pad's function.
- 29: leaving solo restores the mutes; a muted lane's title says MUTED. (Since
  2026-12-27 solo is the mixer's and never touches the mutes.)
- 30: a tap on the playing pad queues a stop. A double tap still launches now, and
  the dark-pad rule stays.
- 31: scene mode's titles begin with SCENES in green, every title has the lane's
  number, and a stop-all shows until it happens.
- 32: three taps before a tempo is written.

**Decision C, the key colours**: "adopt push coloring". The root is cyan, the key
green and a held pad white, as on the Launchpad and the Push. This replaces the
red and yellow the owner asked for on 2026-12-23. The pads' layout did not change.

**Decision E, the stage lock** on LOCK, as described above.

**The sixteen open choices**:

| | choice | ruling |
|---|---|---|
| G1 | a dark A–H button | does nothing; a dark scene pad still stops everything |
| G2 | RESTART with the clock stopped | also starts it |
| G3 | REC during a take | ends it, with SHIFT or without |
| G4 | the second SHIFT+STOP | removes the clip from its pad, not only its notes |
| G5 | SHIFT+pad clip edits | only in PAD MODE and STEP |
| G6 | SOLO | works by setting the lane mutes (replaced on 2026-12-27: it is the mixer channel's SOLO) |
| G7 | the knobs while VOLUME is held | the eight lanes' volumes |
| G8 | FIXED VEL's level | 100 |
| G9 | NOTE REPEAT | starts at 1/16, notes last half the gap, 120 BPM with no clock |
| G10 | the scene shown as playing | only while every playing lane is on its row |
| G11 | white keys while recording | the notes the clip is sounding |
| G12 | SELECT + a dark pad | makes the clip and opens it in STEP |
| G13 | SHIFT + pads 3 to 6 | not used |
| G14 | Nudge at the clip's edge | wraps round |
| G15 | Semitone in CHORDS | does nothing; only Octave moves the chords |
| G16 | a step with two marks | red wins |

## Not settled yet

These need the owner at the device:

- The help's layout and wording, which are mine.
- Whether the help's 13-pixel text reads well on the Maschine's screens.
- How the flashing and steady lights look on the panel.

And still open:

- The points marked "my choice" on this page.
- More ways to set a new clip's length (the owner: "we'll worry about making
  that more customizable next"). The key knob moves the root only, not the
  scale.
- Knob and pad feel on the device (see the daemon's README).
