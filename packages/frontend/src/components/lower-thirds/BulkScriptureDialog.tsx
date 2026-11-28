import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { IonButton, IonReorderGroup, IonSpinner } from "@ionic/react";
import type { ItemReorderEventDetail } from "@ionic/react";
import type { CommandResult, LowerThirdCommand } from "@invisible-av-booth/shared";
import {
  TEST_ID_BULK_SCRIPTURE_CANCEL,
  TEST_ID_BULK_SCRIPTURE_DIALOG,
  TEST_ID_BULK_SCRIPTURE_HINT,
  TEST_ID_BULK_SCRIPTURE_PROGRESS,
  TEST_ID_BULK_SCRIPTURE_ROWS,
  TEST_ID_BULK_SCRIPTURE_SAVE,
} from "../../constants/testIds";
import { useResizeObserver } from "../../hooks/useResizeObserver";
import { logger } from "../../logger";
import { remToPx } from "../../utils/rem";
import { ConfirmationModal } from "../ConfirmationModal";
import { Modal } from "../Modal";
import type { ScriptureReferenceInputHandle } from "../scripture/ScriptureReferenceInput";
import { BulkScriptureRow } from "./BulkScriptureRow";
import type { BulkRowLayout } from "./BulkScriptureRow";
import {
  classifyRow,
  countNonBlank,
  createBlankRow,
  decideEndVerseFocus,
  deleteRow,
  getSaveQueue,
  moveRow,
  patchRow,
  removeSavedRow,
  setRowError,
} from "./bulkScriptureRows";
import type { BulkRow } from "./bulkScriptureRows";
import { runBulkSave } from "./runBulkSave";
import "./BulkScriptureDialog.css";

/**
 * Width of the dialog body, in rem, at which rows switch from stacked blocks (narrow) to one line (wide).
 *
 * Derived from the minimum widths in shared.css (.scripture-field-book 9rem, .scripture-field-number 7rem
 * x 3): handle 2.5 + trash 2.5 + Book 9 + numbers 21 + five 0.5 gaps + row padding and border (about 1.1)
 * = 38.6rem, rounded up. Keep it in step with those minimums. In rem, compared via remToPx at render time,
 * so the switch point is the same on every device even though the dashboard scales its root font size.
 */
export const BULK_WIDE_MIN_WIDTH_REM = 39;

type SaveStatus = { status: "idle" } | { status: "saving"; savingKey: string; position: number; total: number };

interface BulkScriptureDialogProps {
  sendCommand: (command: LowerThirdCommand) => Promise<CommandResult>;
  onClose: () => void;
}

const FIRST_ROW_KEY = "row-0";

/**
 * Bulk Scripture: enter many references before a service, order them, and save them all at once
 * (lower-thirds-bulk-scripture spec). The row rules live in bulkScriptureRows.ts and the sequential send in
 * runBulkSave.ts; this component only wires them to the UI.
 */
export function BulkScriptureDialog({ sendCommand, onClose }: BulkScriptureDialogProps): ReactNode {
  const keyCounter = useRef(1);
  const nextKey = useCallback((): string => `row-${keyCounter.current++}`, []);

  const [rows, setRows] = useState<BulkRow[]>(() => [createBlankRow(FIRST_ROW_KEY)]);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [save, setSave] = useState<SaveStatus>({ status: "idle" });
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const rowsContainerRef = useRef<HTMLDivElement>(null);
  const handles = useRef(new Map<string, ScriptureReferenceInputHandle>());
  const registerCallbacks = useRef(new Map<string, (handle: ScriptureReferenceInputHandle | null) => void>());
  const cancelledRef = useRef(false);
  const runningRef = useRef(false);

  // The save loop checks this before every send so closing the page mid-run stops further sends.
  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  // One stable callback ref per row, so a re-render does not detach and re-attach every row's handle.
  const registerFor = (key: string): ((handle: ScriptureReferenceInputHandle | null) => void) => {
    let callback = registerCallbacks.current.get(key);
    if (!callback) {
      callback = (handle) => {
        if (handle) handles.current.set(key, handle);
        else handles.current.delete(key);
      };
      registerCallbacks.current.set(key, callback);
    }
    return callback;
  };

  // Width 0 (before the first measurement) counts as narrow: stacked rows never overflow a small screen,
  // wide rows would.
  const width = useResizeObserver(rowsContainerRef);
  const layout: BulkRowLayout = width >= remToPx(BULK_WIDE_MIN_WIDTH_REM) ? "wide" : "narrow";

  const isSaving = save.status === "saving";
  const kinds = rows.map(classifyRow);
  const hasIncomplete = kinds.includes("incomplete");
  const completeCount = kinds.filter((kind) => kind === "complete").length;
  // An incomplete row is only flagged once the volunteer has left it, so it never flashes red mid-entry.
  const attentionCount = rows.filter((row, index) => kinds[index] === "incomplete" && row.key !== focusedKey).length;
  const canSave = !isSaving && !hasIncomplete && completeCount > 0;

  // Every way of closing goes through here so none of them can skip the guard (Req 9). Closing mid-save is not offered.
  const requestClose = (): void => {
    if (isSaving) return;
    if (countNonBlank(rows) >= 2) setConfirmDiscardOpen(true);
    else onClose();
  };

  const handleReorder = (event: CustomEvent<ItemReorderEventDetail>): void => {
    const { from, to } = event.detail;
    // complete() with no argument leaves DOM order to React, so the (possibly clamped) state decides the final order.
    event.detail.complete();
    setRows((previous) => moveRow(previous, from, to, nextKey));
  };

  // Runs inside the End Verse change event (a user gesture), so focus and blur are synchronous: iPadOS only
  // opens or keeps the keyboard for focus made within a gesture.
  const handleVerseEndChosen = (key: string): void => {
    const decision = decideEndVerseFocus(rows, key);
    if (decision.action === "focus-book") handles.current.get(decision.key)?.focusBook();
    else handles.current.get(key)?.blur();
  };

  const handleSave = async (): Promise<void> => {
    if (runningRef.current || !canSave) return;
    const queue = getSaveQueue(rows);
    runningRef.current = true;
    const first = queue[0];
    if (first) setSave({ status: "saving", savingKey: first.key, position: 1, total: queue.length });
    try {
      const result = await runBulkSave(queue, sendCommand, {
        onRowStart: (row, position, total) => {
          // An empty patch clears a stale failure message left from an earlier run.
          setRows((previous) => patchRow(previous, row.key, {}, nextKey));
          setSave({ status: "saving", savingKey: row.key, position, total });
        },
        onRowSaved: (row) => setRows((previous) => removeSavedRow(previous, row.key, nextKey)),
        isCancelled: () => cancelledRef.current,
      });
      if (cancelledRef.current) return;
      if (result.status === "failed") {
        logger.warn("Bulk scripture save stopped at a failed row", { context: { total: queue.length, failedKey: result.key, message: result.message } });
        setRows((previous) => setRowError(previous, result.key, result.message));
        setSave({ status: "idle" });
      } else {
        logger.info("Bulk scripture saved", { context: { count: queue.length } });
        onClose();
      }
    } finally {
      runningRef.current = false;
    }
  };

  const footer = (
    <div className="bulk-footer">
      <div className="bulk-footer-status" aria-live="polite">
        {save.status === "saving" ? (
          <>
            <IonSpinner name="crescent" />
            <span data-testid={TEST_ID_BULK_SCRIPTURE_PROGRESS}>
              Saving {save.position} of {save.total}…
            </span>
          </>
        ) : attentionCount > 0 ? (
          <span className="bulk-footer-hint" data-testid={TEST_ID_BULK_SCRIPTURE_HINT}>
            {attentionCount === 1 ? "1 row needs attention" : `${attentionCount} rows need attention`}
          </span>
        ) : null}
      </div>
      <div className="bulk-footer-actions">
        <IonButton fill="outline" onClick={requestClose} disabled={isSaving} data-testid={TEST_ID_BULK_SCRIPTURE_CANCEL}>
          Cancel
        </IonButton>
        <IonButton onClick={() => void handleSave()} disabled={!canSave} data-testid={TEST_ID_BULK_SCRIPTURE_SAVE}>
          Save
        </IonButton>
      </div>
    </div>
  );

  const discardCount = countNonBlank(rows);

  return (
    <>
      <Modal isOpen={true} onClose={requestClose} header="Add Bulk Scripture" footer={footer}>
        <div ref={rowsContainerRef} data-testid={TEST_ID_BULK_SCRIPTURE_DIALOG} data-state={isSaving ? "saving" : "idle"}>
          <IonReorderGroup className="bulk-rows" disabled={isSaving} data-testid={TEST_ID_BULK_SCRIPTURE_ROWS} onIonItemReorder={handleReorder}>
            {rows.map((row, index) => {
              const isTrailingBlank = index === rows.length - 1 && kinds[index] === "blank";
              return (
                <BulkScriptureRow
                  key={row.key}
                  row={row}
                  index={index}
                  kind={kinds[index] ?? "blank"}
                  isTrailingBlank={isTrailingBlank}
                  layout={layout}
                  isSaving={save.status === "saving" && save.savingKey === row.key}
                  isLocked={isSaving}
                  isFocused={focusedKey === row.key}
                  autoFocus={row.key === FIRST_ROW_KEY}
                  onPatch={(patch) => setRows((previous) => patchRow(previous, row.key, patch, nextKey))}
                  onDelete={() => setRows((previous) => deleteRow(previous, row.key, nextKey))}
                  onVerseEndChosen={() => handleVerseEndChosen(row.key)}
                  onFocusWithin={() => setFocusedKey(row.key)}
                  onBlurWithin={() => setFocusedKey((current) => (current === row.key ? null : current))}
                  registerHandle={registerFor(row.key)}
                />
              );
            })}
          </IonReorderGroup>
        </div>
      </Modal>
      <ConfirmationModal
        isOpen={confirmDiscardOpen}
        title={`Discard ${discardCount} ${discardCount === 1 ? "reference" : "references"}?`}
        body="They have not been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={onClose}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
}
