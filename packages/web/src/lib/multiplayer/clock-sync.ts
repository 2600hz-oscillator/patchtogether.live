/** Four-timestamp exchange: performance.now() on the client, epoch ms on the
 * server. Half the transit time bounds uncertainty from path asymmetry. */
export interface ClockObservation {
  clientSendTs: number;
  serverRecvTs: number;
  serverSendTs: number;
  clientRecvTs: number;
}
export interface ClockSyncSample { offsetMs: number; rttMs: number; }
export interface ClockSyncSnapshot {
  offsetMs: number | null;
  rttMs: number | null;
  uncertaintyMs: number | null;
  /** Enough exchanges to select a sample; not a guarantee of accuracy. */
  converged: boolean;
  sampleCount: number;
}
const BURST_SAMPLES = 8;
const FILTER_WINDOW = 16;

/**
 * How fast this tab's clock and the service's may drift apart, at most, as a
 * fraction (50 ppm). An engineering bound, not a measurement: an ordinary
 * computer's clock is off by tens of parts per million at worst, and
 * performance.now() is not corrected by the network time service the way the
 * server's clock is. A sample's uncertainty grows by this much for every
 * millisecond it ages, so an old sample with a short round trip does not
 * outlive its accuracy once samples come only every half a minute.
 */
export const MAX_DRIFT = 50e-6;

/** Server timestamps are whole milliseconds; allow for that when judging
 *  whether two samples can both be true. */
const TIMESTAMP_SLACK_MS = 2;

interface Sample extends ClockSyncSample { atMs: number; }

export class ClockSyncEstimator {
  private samples: Sample[] = [];

  observe(obs: ClockObservation): ClockSyncSnapshot {
    const { clientSendTs, serverRecvTs, serverSendTs, clientRecvTs } = obs;
    const elapsed = clientRecvTs - clientSendTs;
    const processing = serverSendTs - serverRecvTs;
    if (![clientSendTs, serverRecvTs, serverSendTs, clientRecvTs].every(Number.isFinite)
      || elapsed < 0 || processing < 0 || processing > elapsed) return this.snapshot();
    const sample: Sample = {
      offsetMs: ((serverRecvTs - clientSendTs) + (serverSendTs - clientRecvTs)) / 2,
      rttMs: elapsed - processing,
      atMs: clientRecvTs,
    };
    // Each sample says the true offset lies within half its round trip of
    // its own offset. If the new sample and the current best cannot both be
    // true, one of the clocks jumped between them: a laptop slept with its
    // socket still open (performance.now() stands still in sleep), or the
    // service's clock stepped. The older samples describe a clock that is
    // gone, so start again from this one.
    const best = this.best(clientRecvTs);
    if (best && Math.abs(sample.offsetMs - best.sample.offsetMs)
      > sample.rttMs / 2 + best.uncertaintyMs + TIMESTAMP_SLACK_MS) this.samples = [];
    this.samples.push(sample);
    if (this.samples.length > FILTER_WINDOW) this.samples.shift();
    return this.snapshot();
  }

  reset(): void { this.samples = []; }

  /** The sample with the smallest uncertainty at `nowMs`: half its round trip,
   *  plus the drift it may have gathered since it was taken. */
  private best(nowMs: number): { sample: Sample; uncertaintyMs: number } | null {
    let out: { sample: Sample; uncertaintyMs: number } | null = null;
    for (const sample of this.samples) {
      const uncertaintyMs = sample.rttMs / 2 + MAX_DRIFT * Math.max(0, nowMs - sample.atMs);
      if (!out || uncertaintyMs <= out.uncertaintyMs) out = { sample, uncertaintyMs };
    }
    return out;
  }

  snapshot(): ClockSyncSnapshot {
    const latest = this.samples.at(-1);
    const best = latest ? this.best(latest.atMs) : null;
    return {
      offsetMs: best?.sample.offsetMs ?? null,
      rttMs: best?.sample.rttMs ?? null,
      uncertaintyMs: best?.uncertaintyMs ?? null,
      converged: this.samples.length >= BURST_SAMPLES,
      sampleCount: this.samples.length,
    };
  }

  _debugSamples(): readonly ClockSyncSample[] { return this.samples; }
}
export function toSharedTime(perfNowMs: number, snapshot: ClockSyncSnapshot): number | null {
  return snapshot.offsetMs === null ? null : perfNowMs + snapshot.offsetMs;
}
