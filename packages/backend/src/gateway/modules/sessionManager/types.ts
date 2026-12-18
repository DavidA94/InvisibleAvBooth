import type { BUS_SESSION_MANAGER_STATE_CHANGED } from "../../../eventBus/types.js";
import type { SessionManagerState } from "@invisible-av-booth/shared";

// EventMap slice — merged into the root EventMap in eventBus.ts
export interface SessionManagerEventMap {
  [BUS_SESSION_MANAGER_STATE_CHANGED]: SessionManagerState;
}
