import { useCallback, useRef, useState } from "react";
import type { SessionManagerCommand } from "@invisible-av-booth/shared";
import { useStore } from "../../store";
import { logger } from "../../logger";
import { useSessionManager } from "../../hooks/useSessionManager";
import type { SessionManagerCommandResult } from "../../hooks/useSessionManager";
import { getResultToastMessage, isUnexpectedFailure } from "./sessionManagerLogic";

/** What is waiting for the backend: the footer button, or the row a select/delete was sent from. */
export type PendingCommand = { kind: "create" } | { kind: "delete-all" } | { kind: "row"; sessionId: string };

// Toast ids must be unique: removeNotification() filters by id, so two toasts that shared one would both vanish when
// the first is shown. Date.now() alone collides within a millisecond.
let toastCounter = 0;

/**
 * Sends one Session Manager command at a time and turns every answer into the toast the requirements name.
 *
 * - One command at a time (Req 13.6): the guard is a ref, not state, so a double tap in the same frame cannot slip a
 *   second command past a not-yet-rendered pending flag.
 * - The widget always sends; the backend decides (Req 8.1). Its answer picks the toast.
 * - Only this tablet toasts; other tablets just see the list change (design D10).
 * - Unexpected failures are logged with the user id (Req 12.4); refusals and not-found are expected and are not.
 */
export function useSessionCommandRunner(): {
  pending: PendingCommand | null;
  run: (command: SessionManagerCommand, pendingAs: PendingCommand) => Promise<SessionManagerCommandResult | null>;
} {
  const { sendCommand } = useSessionManager();
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(
    async (command: SessionManagerCommand, pendingAs: PendingCommand): Promise<SessionManagerCommandResult | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(pendingAs);
      try {
        const result = await sendCommand(command);
        const store = useStore.getState();
        // Announced without moving focus (Req 10.10): NotificationLayer shows toasts with Ionic's ion-toast, whose
        // content element is role="status" aria-live="polite" aria-atomic="true" and which never takes focus
        // (verified in @ionic/core components/ion-toast.js). No extra live region is needed.
        const toast = getResultToastMessage(command, result, store.sessionManagerState.maxSessions);
        if (toast) store.addNotification({ id: `session-manager-${++toastCounter}`, level: "toast", severity: toast.severity, message: toast.message });
        if (isUnexpectedFailure(result) && !result.success) {
          logger.warn("Session Manager command failed", {
            ...(store.user ? { userId: store.user.id } : {}),
            context: { command: command.type, code: result.code },
          });
        }
        return result;
      } finally {
        inFlight.current = false;
        setPending(null);
      }
    },
    [sendCommand],
  );

  return { pending, run };
}
