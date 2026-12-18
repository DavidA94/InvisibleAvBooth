import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getSessionDisplayName } from "@invisible-av-booth/shared";
import type { SessionSummary } from "@invisible-av-booth/shared";
import { WidgetContainer } from "../WidgetContainer";
import { WidgetErrorOverlay } from "../WidgetErrorOverlay";
import { ConfirmationModal } from "../ConfirmationModal";
import { useStore } from "../../store";
import { useLiveActivity } from "../../hooks/useLiveActivity";
import { useSessionManager } from "../../hooks/useSessionManager";
import { SessionRow } from "./SessionRow";
import { SessionManagerActions } from "./SessionManagerActions";
import { useSessionCommandRunner } from "./useSessionCommandRunner";
import { formatDeleteAllTitle, getLiveReason, getLockStatusText, needsDeleteAllConfirmation, needsDeleteConfirmation } from "./sessionManagerLogic";
import type { ConnectionStatus } from "../../types";
import { TEST_ID_SESSION_MANAGER_LIST, TEST_ID_SESSION_MANAGER_LOADING, TEST_ID_SESSION_MANAGER_WIDGET } from "../../constants/testIds";
import "./SessionManagerWidget.css";

type Confirmation = { kind: "delete"; summary: SessionSummary } | { kind: "delete-all" };

/**
 * Session Manager dashboard widget (session-manager spec): prepare several sessions, load one with a tap, start a new
 * one, delete one, or delete all.
 *
 * The widget never decides an outcome itself. It always sends the command; the backend's answer (Live lock, limit,
 * not found) picks the toast (Req 8.1). Its own Live and limit state only decide how controls look and what the
 * status line says, so a stale store can never lock a volunteer out of something the backend would allow.
 */
export function SessionManagerWidget(): ReactNode {
  const { state } = useSessionManager();
  const socketConnected = useStore((s) => s.socketConnected);
  const liveReason = getLiveReason(useLiveActivity());
  const { pending, run } = useSessionCommandRunner();
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const deleteAllRef = useRef<HTMLButtonElement>(null);
  const newRef = useRef<HTMLButtonElement>(null);
  const focusSelectedAfterUpdate = useRef(false);
  const lockStatusId = useId();

  const loading = state.selectedId === "";
  const canSend = socketConnected && !loading;
  const isLocked = liveReason !== null;

  const registerButton = useCallback((sessionId: string, element: HTMLButtonElement | null) => {
    if (element) rowButtons.current.set(sessionId, element);
    else rowButtons.current.delete(sessionId);
  }, []);

  // Keep the loaded session in view after a load, New or delete (Req 2.9), and move focus to it after a delete so it
  // is never lost to the page (Req 10.11). Runs after the new state has rendered the row.
  useEffect(() => {
    const button = rowButtons.current.get(state.selectedId);
    button?.scrollIntoView?.({ block: "nearest" });
    if (focusSelectedAfterUpdate.current) {
      focusSelectedAfterUpdate.current = false;
      (button ?? newRef.current)?.focus();
    }
  }, [state.selectedId, state.sessions]);

  const handleSelect = (summary: SessionSummary): void => {
    // A tap anywhere while some row's Delete is showing only closes it (Req 3.1, lower-thirds Req 9.9).
    if (openRowId !== null) {
      setOpenRowId(null);
      return;
    }
    if (!canSend || summary.id === state.selectedId) return; // tapping the loaded session does nothing (Req 3.7)
    void run({ type: "select", sessionId: summary.id }, { kind: "row", sessionId: summary.id });
  };

  const sendDelete = async (summary: SessionSummary): Promise<void> => {
    const result = await run({ type: "delete", sessionId: summary.id }, { kind: "row", sessionId: summary.id });
    if (result?.success) focusSelectedAfterUpdate.current = true;
  };

  const handleDelete = (summary: SessionSummary): void => {
    if (!canSend) return;
    if (needsDeleteConfirmation(summary)) setConfirmation({ kind: "delete", summary });
    else void sendDelete(summary);
  };

  const sendDeleteAll = async (): Promise<void> => {
    const result = await run({ type: "delete-all" }, { kind: "delete-all" });
    if (result?.success) deleteAllRef.current?.focus();
  };

  const handleDeleteAll = (): void => {
    if (!canSend) return;
    if (needsDeleteAllConfirmation(state)) setConfirmation({ kind: "delete-all" });
    else void sendDeleteAll();
  };

  const handleNew = (): void => {
    if (canSend) void run({ type: "create" }, { kind: "create" });
  };

  // The shared Modal does not return focus (Req 10.12 known gap), so the widget does it for both modals.
  const closeConfirmation = (): void => {
    const opener = confirmation?.kind === "delete" ? rowButtons.current.get(confirmation.summary.id) : deleteAllRef.current;
    setConfirmation(null);
    opener?.focus();
  };

  const confirm = (): void => {
    const current = confirmation;
    setConfirmation(null);
    if (current?.kind === "delete") void sendDelete(current.summary);
    else if (current?.kind === "delete-all") void sendDeleteAll();
  };

  const connections: ConnectionStatus[] = [{ label: "Server", status: socketConnected ? "healthy" : "unhealthy" }];

  return (
    <WidgetContainer title="Session Manager" connections={connections}>
      <WidgetErrorOverlay isVisible={!socketConnected} message="Not connected" actionLabel="Reconnecting…" isPending={false} display="flex-column">
        <div className="session-manager-widget" data-testid={TEST_ID_SESSION_MANAGER_WIDGET} data-status={socketConnected ? "online" : "offline"}>
          {loading ? (
            <p className="sm-loading" data-testid={TEST_ID_SESSION_MANAGER_LOADING}>
              Loading sessions…
            </p>
          ) : (
            <ul className="sm-list" data-testid={TEST_ID_SESSION_MANAGER_LIST} aria-label="Sessions">
              {state.sessions.map((summary) => (
                <SessionRow
                  key={summary.id}
                  summary={summary}
                  isSelected={summary.id === state.selectedId}
                  isDeleteBlocked={isLocked && summary.id === state.selectedId}
                  isPending={pending?.kind === "row" && pending.sessionId === summary.id}
                  forceClose={openRowId !== summary.id}
                  onSelect={handleSelect}
                  onDelete={handleDelete}
                  onOpen={() => setOpenRowId(summary.id)}
                  onClose={() => setOpenRowId((current) => (current === summary.id ? null : current))}
                  registerButton={registerButton}
                />
              ))}
            </ul>
          )}
          <SessionManagerActions
            lockStatusText={liveReason ? getLockStatusText(liveReason) : null}
            lockStatusId={lockStatusId}
            isLocked={isLocked || !canSend}
            isAtLimit={state.sessions.length >= state.maxSessions}
            pending={pending?.kind === "create" || pending?.kind === "delete-all" ? pending.kind : null}
            deleteAllRef={deleteAllRef}
            newRef={newRef}
            onDeleteAll={handleDeleteAll}
            onNew={handleNew}
          />
        </div>
      </WidgetErrorOverlay>
      <ConfirmationModal
        isOpen={confirmation !== null}
        title={confirmation?.kind === "delete" ? `Delete ${getSessionDisplayName(confirmation.summary.speaker)}?` : formatDeleteAllTitle(state.sessions.length)}
        body={
          confirmation?.kind === "delete"
            ? "Its details and lower thirds will be removed."
            : "All sessions and their lower thirds will be deleted. This cannot be undone."
        }
        confirmLabel={confirmation?.kind === "delete" ? "Delete" : "Delete all"}
        cancelLabel="Cancel"
        confirmVariant="danger"
        onConfirm={confirm}
        onCancel={closeConfirmation}
      />
    </WidgetContainer>
  );
}
