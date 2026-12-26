# Maschine+ usability review: what changed (2026-12-24)

On 2026-12-24 the owner asked for "an adversaiaral review of everything we have
based on usability and prior art". I came back with 14 suggestions. The owner
replied: "i accept all your suggestions, please implement all but also give me
a .md explaining the changes you made". This is that file.

The full guide to the controls is [../maschine-modes.md](../maschine-modes.md).
This page says what each suggestion changed, why, and which choices inside it
were mine. Only the "accept all" is an owner ruling; every "my choice" below
is still open.

**Nothing changes on the Maschine itself.** Knob touches already reach the app
as ordinary button presses, so all of this is app code. The program on the
Maschine stays as it is.

## The 14 changes

### 1. Undo and redo on the device

**Why.** Every edit on the Maschine (steps, clear, paste) could only be undone
in the app. On a Maschine, SHIFT and pads 1 and 2 are Undo and Redo, printed
on the panel.

**Now.** SHIFT + pad 1 undoes and SHIFT + pad 2 redoes, through the clip
player's own undo, the same one as the app's undo for clip edits. Each press
on the Maschine is one undo step. Before, two quick presses could merge into
one, because the clip player groups edits made within 0.3 seconds of each
other (that suits a drag on the card, not separate presses). The 5-second
"Delete clip?" question stays, and undo is now the net under it.

### 2. SELECT + pad edits a clip; SHIFT + pad does what is printed

**Why.** On a Maschine, SHIFT + pad does what is printed above each pad, and
SELECT + pad picks one. Using SHIFT + pad for "edit this clip" took over
sixteen printed functions.

**Now.** I used option b, which I had recommended:

- **SELECT + pad** does what SHIFT + pad used to do: on a clip, open it in
  STEP; on a dark pad, make a new empty clip.
- **SHIFT + pad** does what is printed: 1 Undo, 2 Redo, 7 and 8 Nudge, 9 Clear,
  10 Clear auto, 11 Copy, 12 Paste, 13 to 16 Semitone and Octave.

My choices:

- SHIFT + pad works in every mode, because the panel prints it everywhere.
- Pads 3 to 6 (Step undo, Step redo, Quantize, Quantize 50%) do nothing yet and
  say `Not used here`. The app has no separate step-level undo, and notes made
  here always sit exactly on steps, so there is nothing to quantize.
- "The clip" for 7 to 12 is STEP's clip: the one opened with SELECT + pad, or
  the playing one, or the lane's first note clip.
- Nudge wraps round: a note pushed off one end comes back at the other. A long
  note is cut so it never runs past the end of the clip.
- Semitone and octave move the keyboard. In STEP they move the note you are
  placing. In CHORDS only the octave moves, because chords stay in the key.

**Kept.** Option b read as reversing SCENE and PATTERN as well, but suggestion
3 needs PATTERN held to show what is on the clipboard. So SCENE + pad still
copies and PATTERN + pad still pastes, as the owner asked earlier that day.

### 3. DUPLICATE, and seeing what is on the clipboard

**Why.** On a Maschine you hold DUPLICATE, hit the thing to copy, then hit
where it goes. And pasting blind is a guess: you need to see what you are
about to paste.

**Now.** Hold DUPLICATE, hit a clip (it flashes white), then hit one or more
pads; each gets a copy. It goes through the app's clipboard, the same one as
the clip player's right-click copy and paste. While you hold PATTERN, the
screens say what PATTERN + pad would paste: `Paste clip 3 lane 1` on the left
and `16 steps, 4 notes` (or `Audio, 16 steps`) on the right, or `Nothing to
paste`. To show
"clip 3, lane 1", the clipboard now gives out where its clip came from as well
as the clip.

### 4. Recording on a red lane shows pink

**Why.** Recording was red, and lane 1 is red by default, so a clip being
recorded looked like every other clip on that lane.

**Now.** Recording is red, except on a red lane, where it is pink. The help
names the colour the lane really shows.

### 5. Playing is steady, waiting flashes

**Why.** A playing clip flashed bright and a waiting clip flashed dim, so
almost everything on the pads blinked. On Maschine, Push and Launchpad,
something waiting is the thing that blinks.

**Now.** Dim: there is something there. Flashing: waiting to start. Steady
bright: playing. This is the same for clips, scenes, video looks and A to H.

### 6. Help that stays up, and tells you about the button you press

**Why.** Holding IDEAS while reading two screens ties up a hand. And a list of
lines doesn't show where a control is.

**Now.**

- Tap IDEAS (quicker than 0.4 seconds, with nothing else pressed) and the help
  stays up. Tap again to close. Holding works as before.
- While the help is up, a press no longer only gets swallowed. It shows what
  that control does: the help turns to the page with its line and lights that
  line, and the button goes bright. A button with no use here says so across
  the top, for example `MIXER does nothing here`.
- Every button that does something right now is lit dim, so the dark ones do
  nothing here.

**Not done.** I suggested checking that 13-pixel text reads well on the
Maschine's screens. That needs your eyes on the device; nothing changed there.

### 7. Velocity and length on a held step

**Why.** STEP could only make notes at one velocity and one step long. On
Launchpad and Push, holding a step gives you its settings on the knobs.

**Now.** Hold a step: knob 7 is **Velocity** (1 to 127, 2 a click) and knob 8 is
**Length** (one step a click, from one step to the end of the clip). Knobs 5
and 6 are still Chance and Every. A note keeps its other settings when you
change one.

### 8. Hear the note while choosing it in STEP

**Why.** Turning the encoder to pick STEP's note showed only its name, so you
had to place it to hear it.

**Now.** Each click plays the note briefly, for a quarter of a second at
velocity 100. It stays quiet during a recording, so it is never recorded.

### 9. REC starts straight away

**Why.** REC from PAD MODE asked "Select a lane" first. That is an extra step
every time, and the lane you want is nearly always the one on the screens.

**Now.** REC (or SHIFT + REC for overdub) arms the lane on the screens at once,
from any mode or view, and the pads become a keyboard. Before the first note,
the lane buttons flash: press one to move the take there. The empty clip it
waited in goes away, so nothing is left behind. Pressing the take's own lane
says `Recording here`; a full lane says `Lane is full`.

### 10. The printed buttons do what they say

**Why.** MUTE, SOLO, TEMPO, TAP, VOLUME, FIXED VEL, RESTART and NOTE REPEAT are
printed on the panel and did nothing.

**Now.**

- **MUTE + lane button**: mute or unmute that lane (the clip player's lane
  mutes).
- **SOLO + lane button**: hear only that lane. Do it again on the same lane to
  hear every lane. My choice: solo sets the mutes, so the app shows it too.
- While MUTE or SOLO is held, the lane buttons show what you hear: bright for
  heard, dim for muted.
- **TEMPO + encoder**: the tempo, 1 BPM a click, 0.1 with SHIFT.
- **TAP**: tap twice or more; it averages the last five taps.
- **VOLUME + encoder**: the picked lane's volume on the mixer. My choice: while
  VOLUME is held, the eight knobs are all eight lanes' volumes.
- **FIXED VEL**: every pad plays at velocity 100 (my choice of level).
- **RESTART**: every lane back to the start of its clip. My choice: it starts
  a stopped clock too.
- **PLAY** while the clock runs now stops it, as on a Maschine.
- **NOTE REPEAT**: hold it with pads in KEYBOARD or CHORDS and the notes
  repeat with the clock. NOTE REPEAT + encoder picks 1/4, 1/8, 1/8T, 1/16, 1/16T
  or 1/32. My choices: 1/16 to start, each note held for half its gap, and 120
  BPM when there is no clock.

### 11. Touch a knob to see it; SHIFT for fine turns

**Why.** On a Maschine, touching a knob shows its control. Ours showed
nothing until you turned it, which changes the sound.

**Now.** Touching a knob shows its name and value big on its screen. Turning
with SHIFT held moves a fifth as far as usual. A touch while SHIFT is held
does not count as a SHIFT tap, which would switch overdub during a take.

### 12. In video mode, the eight buttons pick video modules

**Why.** In video mode the buttons above the screens did nothing, and the only
way to reach a module was to turn the encoder through the list.

**Now.** They pick video modules 1 to 8, in the same order as the encoder. The
one on the screen is bright, the other modules are dim, and a button with no
module is dark.

### 13. SHIFT + CHANNEL goes back

**Why.** With three modes, going back meant two presses forward.

**Now.** SHIFT + CHANNEL goes back one mode.

### 14. Step marks differ in brightness, not just colour

**Why.** STEP's marks were told apart only by colour, and on a panel lit at an
angle similar colours are hard to tell apart.

**Now.** A note that always plays is bright, a note that plays only sometimes
(purple, orange, red) is dim, another note is grey, and an empty step is dim
grey.

## Mistakes in the new code, caught by its tests

These were in my first version of the changes above, and are fixed before
anything was pushed:

- A knob touch while SHIFT was held counted as a SHIFT tap.
- NOTE REPEAT + encoder changed the rate with nothing on the screen. It now
  shows `Repeat 1/8`.
- The repeat-rate turn moved one step however far you turned. It now follows
  every click, like the tempo.

The first two were caught by the help test: it presses every button, alone
and with every held button, in every mode, and checks the help lists exactly
what does something. The browser test for NOTE REPEAT caught the third. I checked that test works by taking the MUTE line out of the help:
  it failed, naming `MUTE+BUTTON_1`, and passed again once I put the line back.

## The preview

The design canvas has a new artboard, "The usability review, built": each
change as the screens and pads show it, the real help pictures, and the
choices above for you to rule on.

## Tests

- Unit tests for the modes, help, painter, controller, screens, the rack side,
  the live rack and the clip player: 484, passing three runs in a row.
- Browser tests on the simulated Maschine: 13, passing three runs in a row (39
  of 39). New: REC arming at once and moving the take; SELECT, DUPLICATE, undo
  and MUTE on the real clip player; NOTE REPEAT heard through a real voice,
  with a held key without NOTE REPEAT as the control (it must not repeat); and
  a press while the help is up lights its button and does not act.
- The full test suite (`task test`) passes, and typecheck and lint are clean.

## Trying it on the Maschine

No new program is needed on the Maschine. Open the PR preview, connect, then:

1. SHIFT + CHANNEL: back one mode.
2. In PAD MODE, a launched clip: steady bright while it plays, flashing while it
   waits.
3. SELECT + a clip: STEP opens. Hold a step and turn knobs 7 and 8.
4. Turn the encoder in STEP: you hear each note.
5. SHIFT + pad 9 (Clear), then SHIFT + pad 1 (Undo): the notes come back.
6. Hold DUPLICATE, hit a clip, hit an empty pad.
7. REC from PAD MODE: armed at once; press another lane button before
   playing to move it.
8. MUTE + a lane button; SOLO + a lane button, twice.
9. TEMPO + encoder; TAP four times; VOLUME + encoder.
10. KEYBOARD, hold NOTE REPEAT and a pad; turn the encoder.
11. Touch a knob; turn one with SHIFT held.
12. Tap IDEAS: the help stays up. Press a few buttons, then tap IDEAS again.
13. In video mode, the buttons above the screens.

## Still open

- Whether the help's 13-pixel text reads well on the device.
- Every "my choice" above. The owner ruled on them on 2026-12-26: see "Rulings of
  2026-12-26" in [maschine-modes.md](../maschine-modes.md).
- How the new flashing and steady lights look on the panel.
