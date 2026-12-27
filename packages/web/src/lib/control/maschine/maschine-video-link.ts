// MASCHINE CONTROL — the video transports, behind one seam.
//
// The frame pump ($lib/control/maschine/maschine-screen-pump.ts) knows nothing
// about sockets or MIDI. It asks a `MaschineVideoLink` whether it can take a
// frame now and hands it one PTMF packet. Two links exist:
//
//   websocket  the daemon's socket over USB Ethernet (MASCHINE_VIDEO_WS_URL),
//              one packet per binary message. Fast. Chrome asks the player
//              once for "local network" access before it opens.
//   sysex      the fallback when the socket cannot be opened: the same packet,
//              chunked into SysEx on the control port (chunkMaschineFrame).
//
// BACKPRESSURE. `canSend()` is the transport's own answer: the socket says no
// while its send buffer still holds bytes; Web MIDI exposes no buffer, so the
// SysEx link always says yes. End-to-end flow control is the FRAME ACK the
// pump waits for, which works the same over both.
//
// PURE apart from the injected `WebSocket` constructor, so the node-env unit
// tests drive it with a fake socket.

import { MASCHINE_VIDEO_WS_URL, chunkMaschineFrame } from './maschine-protocol';

export type MaschineVideoTransport = 'websocket' | 'sysex';

export interface MaschineVideoLink {
  readonly transport: MaschineVideoTransport;
  /** True when the link is open and its own buffer is empty. */
  canSend(): boolean;
  /** Hand one PTMF packet (already packed, `seq` inside) to the transport. */
  send(screen: number, seq: number, packet: Uint8Array): void;
  close(): void;
  readonly closed: boolean;
}

/** The fallback: each packet goes out as SysEx chunks on the control port. */
export function createSysexVideoLink(sendMidi: (frame: Uint8Array) => void): MaschineVideoLink {
  let closed = false;
  return {
    transport: 'sysex',
    canSend: () => !closed,
    send(screen, seq, packet) {
      if (closed) return;
      for (const chunk of chunkMaschineFrame(screen, seq, packet)) sendMidi(chunk);
    },
    close() {
      closed = true;
    },
    get closed() {
      return closed;
    },
  };
}

/** The slice of the DOM `WebSocket` the link uses. */
export interface WebSocketLike {
  readonly readyState: number;
  readonly bufferedAmount: number;
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: ArrayBufferView | ArrayBuffer): void;
  close(): void;
}
export type WebSocketCtor = new (url: string) => WebSocketLike;

const WS_OPEN = 1;

/**
 * Open the daemon's video socket. Resolves with the link once it opens, or
 * null if it fails or closes before opening. Call it from the CONNECT click:
 * Chrome's local-network prompt wants a user gesture behind it.
 *
 * `onClosed` fires once if an OPEN link later closes (unplugged, daemon
 * stopped), so the session can fall back to SysEx. Aborting `signal` gives up
 * on a socket that has not opened yet (it can hang for as long as the prompt
 * is up, or the address does not answer); it does nothing to an open link.
 */
export function openWebSocketVideoLink(
  opts: { url?: string; WebSocket?: WebSocketCtor | null; onClosed?: () => void; signal?: AbortSignal } = {},
): Promise<MaschineVideoLink | null> {
  const Ctor =
    opts.WebSocket !== undefined
      ? opts.WebSocket
      : typeof WebSocket === 'function'
        ? (WebSocket as unknown as WebSocketCtor)
        : null;
  if (!Ctor) return Promise.resolve(null);
  let ws: WebSocketLike;
  try {
    ws = new Ctor(opts.url ?? MASCHINE_VIDEO_WS_URL);
  } catch {
    return Promise.resolve(null);
  }
  ws.binaryType = 'arraybuffer';
  return new Promise((resolve) => {
    let opened = false;
    let closed = false;
    const link: MaschineVideoLink = {
      transport: 'websocket',
      canSend: () => !closed && ws.readyState === WS_OPEN && ws.bufferedAmount === 0,
      send(_screen, _seq, packet) {
        if (closed || ws.readyState !== WS_OPEN) return;
        ws.send(packet);
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          ws.close();
        } catch {
          /* already gone */
        }
      },
      get closed() {
        return closed || (opened && ws.readyState !== WS_OPEN);
      },
    };
    ws.onopen = () => {
      if (closed) return; // given up on
      opened = true;
      resolve(link);
    };
    const fail = () => {
      const wasOpen = opened && !closed;
      closed = true;
      if (!opened) resolve(null);
      else if (wasOpen) opts.onClosed?.();
    };
    ws.onerror = fail;
    ws.onclose = fail;
    opts.signal?.addEventListener('abort', () => {
      if (opened || closed) return;
      closed = true;
      resolve(null);
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    });
  });
}
