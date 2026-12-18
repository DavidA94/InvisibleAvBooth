import type { ReactNode } from "react";
import { IonIcon } from "@ionic/react";
import { checkmarkCircle, trashOutline } from "ionicons/icons";
import { getSessionDisplayName } from "@invisible-av-booth/shared";
import type { SessionSummary } from "@invisible-av-booth/shared";
import { SwipeableRow } from "../SwipeableRow";
import { formatLowerThirdCount, getRowAccessibleName } from "./sessionManagerLogic";
import { TEST_ID_SESSION_MANAGER_DELETE_BUTTON, TEST_ID_SESSION_MANAGER_ROW } from "../../constants/testIds";

interface SessionRowProps {
  summary: SessionSummary;
  isSelected: boolean;
  /** True while Live for the selected row (Req 8.5): Delete looks disabled but still fires so the tap can explain why. */
  isDeleteBlocked: boolean;
  /** True while this row's own command is waiting for the backend. */
  isPending: boolean;
  forceClose: boolean;
  onSelect: (summary: SessionSummary) => void;
  onDelete: (summary: SessionSummary) => void;
  onOpen: () => void;
  onClose: () => void;
  /** Lets the widget move focus to a row after a delete (Req 10.11). */
  registerButton: (sessionId: string, element: HTMLButtonElement | null) => void;
}

/**
 * One session in the Session Manager list (session-manager Req 2, 6, 10).
 *
 * The row body is a real <button> (focusable, Enter/Space activate) whose accessible name carries all three lines and
 * "selected". Selection is shown by a check icon, a heavier border and `aria-current`, never by color alone.
 * Delete is the swipe action, also reachable by Tab (SwipeableRow reveals it on focus). Delete uses `aria-disabled`
 * rather than `disabled`, so a blocked tap still reaches the widget and produces the explanation toast (design D4).
 */
export function SessionRow({
  summary,
  isSelected,
  isDeleteBlocked,
  isPending,
  forceClose,
  onSelect,
  onDelete,
  onOpen,
  onClose,
  registerButton,
}: SessionRowProps): ReactNode {
  const displayName = getSessionDisplayName(summary.speaker);

  const deleteButton = (
    <button
      type="button"
      className={`sm-delete-button ${isDeleteBlocked ? "sm-control-blocked" : ""}`}
      data-testid={TEST_ID_SESSION_MANAGER_DELETE_BUTTON}
      data-state={isDeleteBlocked ? "blocked" : "idle"}
      aria-label={`Delete ${displayName}`}
      aria-disabled={isDeleteBlocked ? "true" : undefined}
      onClick={() => onDelete(summary)}
    >
      <IonIcon icon={trashOutline} className="sm-delete-icon" aria-hidden="true" />
      <span className="sm-delete-label">Delete</span>
    </button>
  );

  return (
    <li className="sm-row-item">
      <SwipeableRow leftActions={deleteButton} leftCount={1} onOpen={onOpen} onClose={onClose} forceClose={forceClose}>
        <button
          type="button"
          ref={(element) => registerButton(summary.id, element)}
          className={`sm-row ${isSelected ? "sm-row--selected" : ""}`}
          data-testid={TEST_ID_SESSION_MANAGER_ROW}
          data-state={isPending ? "pending" : isSelected ? "selected" : "idle"}
          aria-current={isSelected ? "true" : undefined}
          aria-label={getRowAccessibleName(summary, isSelected)}
          onClick={() => onSelect(summary)}
        >
          <span className="sm-row-check" aria-hidden="true">
            {isSelected && <IonIcon icon={checkmarkCircle} />}
          </span>
          <span className="sm-row-text">
            <span className="sm-row-name">{displayName}</span>
            {summary.title && <span className="sm-row-title">{summary.title}</span>}
            <span className="sm-row-count">{formatLowerThirdCount(summary.lowerThirdCount)}</span>
          </span>
        </button>
      </SwipeableRow>
    </li>
  );
}
