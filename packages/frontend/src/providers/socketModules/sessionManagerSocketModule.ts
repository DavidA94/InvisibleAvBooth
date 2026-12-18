import type { Socket } from "socket.io-client";
import { STC_SESSION_MANAGER_STATE } from "@invisible-av-booth/shared";
import type { SessionManagerState } from "@invisible-av-booth/shared";
import { useStore } from "../../store";

/**
 * Session Manager summaries → store (session-manager Req 11.3, 11.4).
 *
 * Not the same as `sessionManifestSocketModule`: that one receives the ONE live manifest; this one receives the list
 * of saved sessions. Only the tablet that sent a command shows a toast (from its acknowledgement); other tablets just
 * see the list change (design D10), so nothing here raises a notification.
 */
export function registerSessionManagerSocketHandlers(socket: Socket): void {
  socket.on(STC_SESSION_MANAGER_STATE, (state: SessionManagerState) => {
    useStore.getState().setSessionManagerState(state);
  });
}
