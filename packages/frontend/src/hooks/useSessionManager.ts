import { useCallback } from "react";
import { CTS_SESSION_MANAGER_COMMAND } from "@invisible-av-booth/shared";
import type { SessionManagerCommand, SessionManagerResult, SessionManagerState } from "@invisible-av-booth/shared";
import { useStore } from "../store";
import { useSocket } from "../providers/SocketProvider";

/** Same limit as the metadata modal's acknowledgement wait (session-manager Req 13.6). */
export const SESSION_COMMAND_TIMEOUT_MS = 5000;

/**
 * A command result as the widget sees it. `NOT_CONNECTED` and `TIMEOUT` are frontend-only: the backend never sends
 * them. Both end in the generic failure path (Req 13.5).
 */
export type SessionManagerCommandResult = SessionManagerResult | { success: false; code: "NOT_CONNECTED" | "TIMEOUT" };

/**
 * Session Manager state plus a command sender.
 *
 * Unlike `useLowerThirdState`, the returned promise ALWAYS settles: on the acknowledgement, after
 * SESSION_COMMAND_TIMEOUT_MS, or when the socket disconnects while waiting. A promise that never settled would leave
 * a button stuck in its pending state during a live service with no way out but a reload.
 */
export function useSessionManager(): {
  state: SessionManagerState;
  sendCommand: (command: SessionManagerCommand) => Promise<SessionManagerCommandResult>;
} {
  const state = useStore((store) => store.sessionManagerState);
  const socket = useSocket();

  const sendCommand = useCallback(
    (command: SessionManagerCommand): Promise<SessionManagerCommandResult> =>
      new Promise<SessionManagerCommandResult>((resolve) => {
        if (!socket) {
          resolve({ success: false, code: "NOT_CONNECTED" });
          return;
        }
        let settled = false;
        const finish = (result: SessionManagerCommandResult): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          socket.off("disconnect", onDisconnect);
          resolve(result);
        };
        const onDisconnect = (): void => finish({ success: false, code: "NOT_CONNECTED" });
        const timer = setTimeout(() => finish({ success: false, code: "TIMEOUT" }), SESSION_COMMAND_TIMEOUT_MS);
        socket.on("disconnect", onDisconnect);
        socket.emit(CTS_SESSION_MANAGER_COMMAND, command, (result: SessionManagerResult) => finish(result));
      }),
    [socket],
  );

  return { state, sendCommand };
}
