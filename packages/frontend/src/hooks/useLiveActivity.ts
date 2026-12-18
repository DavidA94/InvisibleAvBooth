import { computeLiveActivity } from "@invisible-av-booth/shared";
import type { LiveActivity } from "@invisible-av-booth/shared";
import { useStore } from "../store";

/**
 * Livestream / recording protection as the frontend sees it, computed with the shared rule (session-manager Req 14).
 *
 * Every widget that greys controls while live (Reset PTZ, Clear All, Session Manager) reads this hook, so they lock
 * and unlock at the same moments. It only drives appearance: the backend runs the same rule and is the authority.
 * Selecting the two inputs separately keeps re-renders limited to OBS and platform changes.
 */
export function useLiveActivity(): LiveActivity {
  const obsStreaming = useStore((s) => s.obsState.streaming);
  const obsRecording = useStore((s) => s.obsState.recording);
  const platformStates = useStore((s) => s.platformStates);
  return computeLiveActivity({ obsStreaming, obsRecording, platformStatuses: [...platformStates.values()].map((platform) => platform.state) });
}
