/**
 * The single definition of livestream and recording protection (session-manager Req 14, design D11).
 *
 * Every feature that refuses an action while something is on air or being recorded MUST use this function and no
 * other rule: Reset PTZ, the metadata modal's Clear All, and the Session Manager today. Both the backend (which
 * enforces) and the frontend (which only greys controls) call it, so they cannot drift apart. Before this existed,
 * three features each had their own rule and locked at different moments for the same reason.
 *
 * Why platforms count: stream start creates the YouTube/Facebook broadcasts (a network round trip each) BEFORE OBS
 * is asked to stream, so OBS alone reports "not streaming" for seconds after Start. Every platform status except
 * `idle` and `error` counts, because a broadcast is open in all of them. `stopping` and `no_source` (relay dropped,
 * waiting for OBS) both have a way out (Stop works on them), so they cannot leave the lock stuck.
 *
 * Why OBS `commandedState` is NOT an input: it is set only after OBS confirms a start (no earlier signal), and nothing
 * clears it when the output is stopped inside OBS or the app's Stop call fails, so it could hold a lock with nothing
 * live. The case it seemed to cover, OBS dropping mid-stream, is covered by the platforms going to `no_source`.
 *
 * Platform statuses are plain strings so the backend `PlatformStatus` and the frontend `PlatformStreamState` unions
 * both fit without moving either type.
 */
export interface LiveActivity {
  livestream: boolean;
  recording: boolean;
}

export interface LiveActivityInput {
  obsStreaming: boolean;
  obsRecording: boolean;
  platformStatuses: readonly string[];
}

const NOT_LIVE_PLATFORM_STATUSES: ReadonlySet<string> = new Set(["idle", "error"]);

export function computeLiveActivity({ obsStreaming, obsRecording, platformStatuses }: LiveActivityInput): LiveActivity {
  const platformLive = platformStatuses.some((status) => !NOT_LIVE_PLATFORM_STATUSES.has(status));
  return { livestream: obsStreaming || platformLive, recording: obsRecording };
}

/** True when either kind of protection applies. For guards that do not distinguish the two (e.g. Reset PTZ). */
export function isLiveActivity(activity: LiveActivity): boolean {
  return activity.livestream || activity.recording;
}
