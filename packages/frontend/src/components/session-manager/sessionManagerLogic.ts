// Pure message and decision logic for the Session Manager widget (session-manager design "Pure logic"). Kept out of
// the components so every wording in the requirements is unit-tested without rendering anything.
import { getSessionDisplayName } from "@invisible-av-booth/shared";
import type { LiveActivity, NotificationSeverity, SessionManagerCommand, SessionManagerState, SessionSummary } from "@invisible-av-booth/shared";
import type { SessionManagerCommandResult } from "../../hooks/useSessionManager";

/** The four actions the Live lock can refuse (Req 8.3). */
export type SessionActionName = "load" | "create" | "delete-all" | "delete-selected";

export type LiveReason = "livestream" | "recording";

export interface ToastMessage {
  message: string;
  severity: NotificationSeverity;
}

const ACTION_TEXT: Record<SessionActionName, string> = {
  load: "Loading a session",
  create: "Creating a session",
  "delete-all": "Deleting all sessions",
  "delete-selected": "Deleting the selected session",
};

export const GENERIC_FAILURE_MESSAGE = "Something went wrong. Try again.";
export const TIMEOUT_MAYBE_APPLIED_MESSAGE = "No response. Check the session list before trying again.";

export function formatLowerThirdCount(count: number): string {
  return count === 1 ? "1 lower third" : `${count} lower thirds`;
}

/** Which lock applies. A livestream wins over a recording in every message (Req 8.3). */
export function getLiveReason(activity: LiveActivity): LiveReason | null {
  if (activity.livestream) return "livestream";
  if (activity.recording) return "recording";
  return null;
}

export function getBlockedToastMessage(action: SessionActionName, reason: LiveReason): string {
  return `${ACTION_TEXT[action]} cannot be done while a ${reason === "livestream" ? "livestream" : "recording"} is in progress`;
}

/** The visible status line while locked (Req 8.6). The second sentence says how to get out of the lock. */
export function getLockStatusText(reason: LiveReason): string {
  return reason === "livestream" ? "Locked while live. Stop the stream to change sessions." : "Locked while recording. Stop recording to change sessions.";
}

export function getSessionLimitMessage(maxSessions: number): string {
  return `Session limit reached (${maxSessions}). Delete a session to add another.`;
}

/** Which Blocked Action a command is, for the refusal wording. A delete is only ever refused for the selected session. */
export function getActionName(command: SessionManagerCommand): SessionActionName {
  switch (command.type) {
    case "select":
      return "load";
    case "create":
      return "create";
    case "delete-all":
      return "delete-all";
    case "delete":
      return "delete-selected";
  }
}

/**
 * The toast for a command's result, or null when there is nothing to say (tapping the selected session, Req 3.7).
 * Only the tablet that sent the command shows it (design D10).
 */
export function getResultToastMessage(command: SessionManagerCommand, result: SessionManagerCommandResult, maxSessions: number): ToastMessage | null {
  if (result.success) {
    const { outcome } = result;
    switch (outcome.kind) {
      case "already-selected":
        return null;
      case "selected":
        return { message: `Loaded ${outcome.displayName}`, severity: "info" };
      case "created":
        return { message: "New session created", severity: "info" };
      case "deleted":
        if (outcome.replacement === "neighbor")
          return { message: `Session deleted. Loaded ${outcome.displayName ?? getSessionDisplayName(undefined)}.`, severity: "info" };
        if (outcome.replacement === "new") return { message: "Session deleted. New session created.", severity: "info" };
        return { message: "Session deleted", severity: "info" };
      case "deleted-all":
        return { message: "All sessions cleared", severity: "info" };
      case "nothing-to-clear":
        return { message: "Nothing to clear", severity: "info" };
    }
  }

  switch (result.code) {
    case "LIVESTREAM_ACTIVE":
      return { message: getBlockedToastMessage(getActionName(command), "livestream"), severity: "warning" };
    case "RECORDING_ACTIVE":
      return { message: getBlockedToastMessage(getActionName(command), "recording"), severity: "warning" };
    case "SESSION_LIMIT_REACHED":
      return { message: getSessionLimitMessage(maxSessions), severity: "warning" };
    case "SESSION_NOT_FOUND":
      // A delete of a session that is already gone got the result the volunteer wanted (Req 6.11).
      return command.type === "delete"
        ? { message: "Session already deleted", severity: "info" }
        : { message: "That session no longer exists", severity: "warning" };
    case "TIMEOUT":
      // A create or delete-all may have gone through; a blind retry could duplicate or repeat it (Req 13.5).
      return command.type === "create" || command.type === "delete-all"
        ? { message: TIMEOUT_MAYBE_APPLIED_MESSAGE, severity: "error" }
        : { message: GENERIC_FAILURE_MESSAGE, severity: "error" };
    default:
      return { message: GENERIC_FAILURE_MESSAGE, severity: "error" };
  }
}

/** Failures worth a frontend log entry (Req 12.4). Refusals and not-found are expected outcomes, not problems. */
export function isUnexpectedFailure(result: SessionManagerCommandResult): boolean {
  if (result.success) return false;
  return !["LIVESTREAM_ACTIVE", "RECORDING_ACTIVE", "SESSION_LIMIT_REACHED", "SESSION_NOT_FOUND"].includes(result.code);
}

export function needsDeleteConfirmation(summary: SessionSummary): boolean {
  return summary.hasData;
}

export function needsDeleteAllConfirmation(state: SessionManagerState): boolean {
  return state.sessions.some((session) => session.hasData);
}

export function formatDeleteAllTitle(count: number): string {
  return `Delete all sessions (${count})?`;
}

/** Everything a screen reader should hear for a row (Req 10.2): name, title when present, count, and "selected". */
export function getRowAccessibleName(summary: SessionSummary, isSelected: boolean): string {
  const parts = [getSessionDisplayName(summary.speaker)];
  if (summary.title) parts.push(summary.title);
  parts.push(formatLowerThirdCount(summary.lowerThirdCount));
  if (isSelected) parts.push("selected");
  return parts.join(", ");
}
