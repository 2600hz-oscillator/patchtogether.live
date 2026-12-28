// Modules that stay silent, or dark, until something is done at the computer: a
// file is picked, or the browser is let use a camera, a microphone or MIDI. The
// Maschine can add them and cannot do that part, so Design says so before Add.
//
// Not here: a module that works as it comes and can load a file too (DX7's
// voices, SAMSLOOP), and one that needs only something plugged in (a game
// controller). maschine-design-live.test.ts looks for new ones.

/** What is needed, after the word "Needs". */
export const MASCHINE_SETUP_IN_APP: Readonly<Record<string, string>> = {
  // a file
  blood: 'the game files from your computer',
  picturebox: 'a picture from your computer',
  videobox: 'a video file from your computer',
  videovarispeed: 'a video file from your computer',
  // the browser asks first
  audioIn: 'a microphone or line in, and permission',
  cameraInput: 'a camera, and permission',
  loopback: 'permission to film this tab',
  chromaconsole: 'the pedal, and permission for MIDI',
  electraControl: 'the Electra, and permission for MIDI',
  launchpadControlLeft: 'the Launchpad, and permission for MIDI',
  linnstrument: 'the LinnStrument, and permission for MIDI',
  midiclock: 'your MIDI gear, and permission for MIDI',
  midiCvBuddy: 'a MIDI keyboard, and permission for MIDI',
  midiLane: 'your MIDI gear, and permission for MIDI',
  midiOutBuddy: 'your MIDI gear, and permission for MIDI',
  outToLaunch: 'a Launchpad, and permission for MIDI',
  ptzcam: 'the camera, and permission for MIDI',
  push2Control: 'the Push 2, and permission for MIDI',
  seqtris: 'a Launchpad, and permission for MIDI',
  trails: 'the touchpad, and permission for MIDI',
  // it talks to another program on the computer
  es9: 'Connect pressed on the module, on screen',
  vstFx: 'Connect pressed on the module, on screen',
  vstInstrument: 'Connect pressed on the module, on screen',
};
