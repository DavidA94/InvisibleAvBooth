import type { FocusEvent, ReactNode, Ref } from "react";
import { useEffect, useRef } from "react";
import { IonButton, IonIcon, IonReorder, IonSpinner } from "@ionic/react";
import { trashOutline, warningOutline } from "ionicons/icons";
import {
  TEST_ID_BULK_SCRIPTURE_ROW,
  TEST_ID_BULK_SCRIPTURE_ROW_DELETE,
  TEST_ID_BULK_SCRIPTURE_ROW_ERROR,
  TEST_ID_BULK_SCRIPTURE_ROW_REORDER,
  TEST_ID_BULK_SCRIPTURE_ROW_STATUS,
} from "../../constants/testIds";
import { ScriptureReferenceInput } from "../scripture/ScriptureReferenceInput";
import type { ScriptureReferenceInputHandle } from "../scripture/ScriptureReferenceInput";
import type { BulkRow, BulkRowPatch, RowKind } from "./bulkScriptureRows";

export type BulkRowLayout = "wide" | "narrow";

/**
 * What the row looks like, in priority order. `incomplete-editing` is an incomplete row that still has
 * focus: it is deliberately not styled as an error so a row never flashes red while the volunteer is still
 * filling it in (Req 8.4).
 */
export type BulkRowState = "saving" | "failed" | "incomplete" | "incomplete-editing" | "complete" | "blank";

export function getRowState(kind: RowKind, error: string | null, isSaving: boolean, isFocused: boolean): BulkRowState {
  if (isSaving) return "saving";
  if (error !== null) return "failed";
  if (kind === "incomplete") return isFocused ? "incomplete-editing" : "incomplete";
  return kind;
}

interface BulkScriptureRowProps {
  row: BulkRow;
  /** Zero-based position, used only to build accessible names ("Reference 3"). */
  index: number;
  kind: RowKind;
  isTrailingBlank: boolean;
  layout: BulkRowLayout;
  /** This row is the one currently being sent. */
  isSaving: boolean;
  /** Any save is in progress: inputs and icon buttons are disabled. */
  isLocked: boolean;
  /** Focus is somewhere inside this row. */
  isFocused: boolean;
  autoFocus: boolean;
  onPatch: (patch: BulkRowPatch) => void;
  onDelete: () => void;
  onVerseEndChosen: () => void;
  onFocusWithin: () => void;
  onBlurWithin: () => void;
  registerHandle: Ref<ScriptureReferenceInputHandle>;
}

/**
 * One reference being composed in the Bulk Scripture dialog.
 *
 * Layout: Wide is a single line, drag handle on the left and trash on the right. Narrow is a block with
 * the handle and trash stacked in a column on the LEFT and Book / Chapter / Verse / End on their own lines.
 * The ScriptureReferenceInput keeps the same position in the children list in both layouts (the trash is a
 * conditional sibling before or after it), so a layout change (rotation, resize) does not remount the
 * selects and the volunteer does not lose focus or the open keyboard.
 *
 * The trailing blank row shows neither handle nor trash (it cannot be moved or deleted), but keeps empty
 * slots so its fields line up with the rows above it.
 */
export function BulkScriptureRow({
  row,
  index,
  kind,
  isTrailingBlank,
  layout,
  isSaving,
  isLocked,
  isFocused,
  autoFocus,
  onPatch,
  onDelete,
  onVerseEndChosen,
  onFocusWithin,
  onBlurWithin,
  registerHandle,
}: BulkScriptureRowProps): ReactNode {
  const rowRef = useRef<HTMLDivElement>(null);
  const number = index + 1;
  const state = getRowState(kind, row.error, isSaving, isFocused);
  const showDanger = state === "incomplete" || state === "failed";

  // Keep the row being sent in view; optional call because jsdom does not implement scrollIntoView.
  useEffect(() => {
    if (isSaving) rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [isSaving]);

  // Focus moving between two controls inside the row also fires blur; only a move to outside counts.
  const handleBlur = (event: FocusEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget)) onBlurWithin();
  };

  const trash = isTrailingBlank ? (
    <span className="bulk-row-slot" aria-hidden="true" />
  ) : (
    <IonButton
      fill="clear"
      color="danger"
      className="bulk-row-delete"
      disabled={isLocked}
      aria-label={`Delete reference ${number}`}
      data-testid={TEST_ID_BULK_SCRIPTURE_ROW_DELETE}
      onClick={onDelete}
    >
      <IonIcon slot="icon-only" icon={trashOutline} />
    </IonButton>
  );

  return (
    <div
      ref={rowRef}
      className={`bulk-row bulk-row-${layout}`}
      role="group"
      aria-label={`Reference ${number}`}
      data-testid={TEST_ID_BULK_SCRIPTURE_ROW}
      data-state={state}
      onFocus={onFocusWithin}
      onBlur={handleBlur}
    >
      <div className="bulk-row-icons">
        {isTrailingBlank ? (
          <span className="bulk-row-slot" aria-hidden="true" />
        ) : (
          <IonReorder className="bulk-row-reorder" aria-label={`Reorder reference ${number}`} data-testid={TEST_ID_BULK_SCRIPTURE_ROW_REORDER} />
        )}
        {layout === "narrow" && trash}
      </div>
      <ScriptureReferenceInput
        ref={registerHandle}
        layout={layout === "wide" ? "inline" : "stacked"}
        bookId={row.bookId}
        chapter={row.chapter}
        verse={row.verse}
        verseEnd={row.verseEnd}
        onBookChange={(bookId) => onPatch({ bookId })}
        onChapterChange={(chapter) => onPatch({ chapter })}
        onVerseChange={(verse) => onPatch({ verse })}
        onVerseEndChange={(verseEnd) => onPatch({ verseEnd })}
        onVerseEndChosen={onVerseEndChosen}
        autoFocus={autoFocus}
        disabled={isLocked}
      />
      {layout === "wide" && trash}
      {(isSaving || showDanger) && (
        <span className="bulk-row-status" data-testid={TEST_ID_BULK_SCRIPTURE_ROW_STATUS}>
          {isSaving ? (
            <IonSpinner name="crescent" aria-label={`Saving reference ${number}`} />
          ) : (
            <IonIcon
              icon={warningOutline}
              role="img"
              aria-label={state === "failed" ? `Reference ${number} could not be saved` : `Reference ${number} is incomplete`}
            />
          )}
        </span>
      )}
      {row.error !== null && (
        <div className="bulk-row-error" role="alert" data-testid={TEST_ID_BULK_SCRIPTURE_ROW_ERROR}>
          {row.error}
        </div>
      )}
    </div>
  );
}
