// The Mediabunny pieces RECORDERBOX uses, and nothing else.
//
// recorderbox-mediabunny.ts loads THIS module with a dynamic import, never
// Mediabunny itself. A dynamic import of the whole package cannot be
// tree-shaken, so the lazy chunk would carry all of Mediabunny (measured 769 KB
// raw against 448 KB for these names). Naming them here keeps the chunk the
// size it was when the import was static.
//
// Do not import this file statically: that would put Mediabunny back in the
// /rack download (rack-bundle-imports.test.ts checks).

export {
  Output,
  Mp4OutputFormat,
  StreamTarget,
  CanvasSource,
  MediaStreamAudioTrackSource,
  AudioSampleSource,
  AudioSample,
  canEncodeVideo,
  canEncodeAudio,
  Input,
  BlobSource,
  Mp4InputFormat,
  BufferTarget,
  Conversion,
} from 'mediabunny';
