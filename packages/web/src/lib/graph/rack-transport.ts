// The rack's transport: TIMELORDE's `running` and `bpm` params, and nothing
// else. The clip player's play button, the top bar's, and Space all come
// through here, so they cannot disagree about what play means.
import { timelordeDef } from '$lib/audio/modules/timelorde';
import { timelordeClockIsTurning } from '$lib/audio/modules/timelorde-transport-state';
import { setNodeParam } from './mutate';

interface ClockNodeLike {
  params?: Record<string, number | undefined> | null;
}

const BPM_DEFAULT = timelordeDef.params.find((p) => p.id === 'bpm')!.defaultValue;

/** Is the rack playing? A new rack is: `running` defaults to on and is not
 *  stored until someone changes it. */
export function isTransportRunning(clock: ClockNodeLike | null | undefined): boolean {
  return !!clock && timelordeClockIsTurning(clock.params ?? {});
}

/** The tempo the rack is set to, as a whole number. */
export function transportBpm(clock: ClockNodeLike | null | undefined): number {
  const v = clock?.params?.bpm;
  return Math.round(typeof v === 'number' ? v : BPM_DEFAULT);
}

export function setTransportRunning(clockId: string, running: boolean): void {
  setNodeParam(clockId, 'running', running ? 1 : 0);
}
