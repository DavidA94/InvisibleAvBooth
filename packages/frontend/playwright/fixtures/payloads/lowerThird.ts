import type { CommandResult } from "@invisible-av-booth/shared";

/** Lower-thirds state as pushed over `stc:lower-third:state`. Happy path by default: overlay connected, nothing active. */
export interface LowerThirdStatePayload {
  active: null;
  library: unknown[];
  phase: "hidden";
  autoDismissAt: null;
  overlayConnected: boolean;
  overlayResolutionCorrect: boolean;
  transitionLocked: boolean;
  overlayStale: boolean;
}

const LOWER_THIRD_STATE_DEFAULTS: LowerThirdStatePayload = {
  active: null,
  library: [],
  phase: "hidden",
  autoDismissAt: null,
  overlayConnected: true,
  overlayResolutionCorrect: true,
  transitionLocked: false,
  overlayStale: false,
};

export function lowerThirdStatePayload(overrides: Partial<LowerThirdStatePayload> = {}): LowerThirdStatePayload {
  return { ...LOWER_THIRD_STATE_DEFAULTS, ...overrides };
}

/** Acknowledgement for `cts:lower-third:command`. Success by default; pass an error message to simulate a rejected command. */
export function lowerThirdCommandResultPayload(error?: string): CommandResult {
  return error === undefined ? { success: true } : { success: false, error };
}
