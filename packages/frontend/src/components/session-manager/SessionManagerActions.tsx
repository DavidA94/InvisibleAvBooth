import type { ReactNode, RefObject } from "react";
import { TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON, TEST_ID_SESSION_MANAGER_LOCK_STATUS, TEST_ID_SESSION_MANAGER_NEW_BUTTON } from "../../constants/testIds";

interface SessionManagerActionsProps {
  lockStatusText: string | null;
  lockStatusId: string;
  isLocked: boolean;
  isAtLimit: boolean;
  pending: "create" | "delete-all" | null;
  deleteAllRef: RefObject<HTMLButtonElement | null>;
  newRef: RefObject<HTMLButtonElement | null>;
  onDeleteAll: () => void;
  onNew: () => void;
}

/**
 * The pinned footer: Live-lock status line, then Delete All (left, red) and New (right).
 *
 * Native buttons with `aria-disabled` instead of `disabled` (design D4): a blocked tap must still run the handler so
 * the volunteer gets the "cannot be done while…" toast, and the button stays in the Tab order so a screen-reader user
 * learns why it is unavailable (the status line is linked with `aria-describedby`).
 *
 * Colors (WCAG AA): Delete All is solid `--color-primary` (deep red) with light text, 4.7:1. The brighter
 * `--color-danger` gives light text only ~3.1:1, so it is not used as a fill. New is a high-contrast outline button
 * rather than a second red one, because the theme's primary color is that same red and two red buttons side by side
 * would defeat the separation that protects Delete All (session-manager Req 7.1).
 */
export function SessionManagerActions({
  lockStatusText,
  lockStatusId,
  isLocked,
  isAtLimit,
  pending,
  deleteAllRef,
  newRef,
  onDeleteAll,
  onNew,
}: SessionManagerActionsProps): ReactNode {
  const newBlocked = isLocked || isAtLimit;
  const stateOf = (blocked: boolean, isPending: boolean): string => (isPending ? "pending" : blocked ? "blocked" : "idle");

  return (
    <div className="sm-footer">
      {lockStatusText && (
        <p id={lockStatusId} className="sm-lock-status" role="status" data-testid={TEST_ID_SESSION_MANAGER_LOCK_STATUS}>
          {lockStatusText}
        </p>
      )}
      <div className="sm-footer-buttons">
        <button
          ref={deleteAllRef}
          type="button"
          className={`sm-footer-button sm-delete-all-button ${isLocked ? "sm-control-blocked" : ""}`}
          data-testid={TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON}
          data-state={stateOf(isLocked, pending === "delete-all")}
          aria-disabled={isLocked ? "true" : undefined}
          aria-describedby={lockStatusText ? lockStatusId : undefined}
          aria-busy={pending === "delete-all" ? "true" : undefined}
          onClick={onDeleteAll}
        >
          Delete All
        </button>
        <button
          ref={newRef}
          type="button"
          className={`sm-footer-button sm-new-button ${newBlocked ? "sm-control-blocked" : ""}`}
          data-testid={TEST_ID_SESSION_MANAGER_NEW_BUTTON}
          data-state={stateOf(newBlocked, pending === "create")}
          aria-disabled={newBlocked ? "true" : undefined}
          aria-describedby={lockStatusText ? lockStatusId : undefined}
          aria-busy={pending === "create" ? "true" : undefined}
          onClick={onNew}
        >
          New
        </button>
      </div>
    </div>
  );
}
