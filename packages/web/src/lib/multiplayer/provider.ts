// The shared-rack transport, as the rest of the app sees it.
//
// Since 2026-12-18 this is WebRTC (rtc-provider.ts): peers hold the document
// between them and a small rendezvous service (packages/signal) introduces
// them. There is no login and no relay. The Hocuspocus relay client this file
// used to construct is gone from the web bundle, and packages/server was
// deleted on 2026-12-21.
//
// Connection lifecycle: the caller (`/r/[id]/+page.svelte`, or the e2e hook in
// +layout.svelte) attaches on mount and calls `provider.destroy()` on unmount.

import * as Y from 'yjs';
import { RtcProvider } from './rtc-provider';

/** The provider type every consumer should name. */
export type CollabProvider = RtcProvider;

export interface AttachProviderOptions {
  /** Room id — the path part of the share link. */
  rackspaceId: string;
  /** Existing Yjs doc to attach the provider to. */
  ydoc: Y.Doc;
  /** The link key — the fragment part of the share link. */
  key: string;
  /** Optional rendezvous URL override; defaults to env-configured. */
  url?: string;
  debug?: boolean;
  /** See RtcProviderOptions. */
  hasRack?: () => boolean;
  /** The room has no seat or queue slot left. The page routes to /full. */
  onCapacityRejected?: () => void;
  /** The key does not match the room (or the hello was malformed). */
  onAuthRejected?: (reason: string) => void;
}

export const CAPACITY_REJECTION_CODE = 'rackspace-full';

type BuildEnv = Record<string, string | undefined>;
const buildEnv = (): BuildEnv =>
  (import.meta as unknown as { env?: BuildEnv }).env ?? {};

/** Port 1236: 1234 is taken by DAWs for OSC, 1235 by the retired relay. */
export const DEFAULT_SIGNAL_URL = (): string => buildEnv().VITE_SIGNAL_URL ?? 'ws://localhost:1236';

function iceServers(): RTCIceServer[] | undefined {
  const raw = buildEnv().VITE_RTC_ICE_SERVERS;
  if (raw === undefined) return undefined;
  try { return JSON.parse(raw) as RTCIceServer[]; } catch { return undefined; }
}

export function attachProvider(opts: AttachProviderOptions): CollabProvider {
  const provider = new RtcProvider({
    signalUrl: opts.url ?? DEFAULT_SIGNAL_URL(),
    roomId: opts.rackspaceId,
    key: opts.key,
    document: opts.ydoc,
    iceServers: iceServers(),
    debug: opts.debug,
    hasRack: opts.hasRack,
  });
  provider.on('authenticationFailed', ((e: { reason: string }) => {
    // The provider does not retry after a rejection; just release it.
    try { provider.destroy(); } catch { /* idempotent */ }
    if (e.reason === CAPACITY_REJECTION_CODE) opts.onCapacityRejected?.();
    else opts.onAuthRejected?.(e.reason);
  }) as (p: never) => void);
  return provider;
}
