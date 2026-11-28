import type { AddLowerThirdInput, ScriptureReference } from "@invisible-av-booth/shared";

/**
 * Pure rules for the Bulk Scripture dialog's row list (lower-thirds-bulk-scripture spec).
 *
 * Why this is a plain module and not component state logic: the rules that matter here (the list always
 * ends in a blank row, a drop never lands below it, a save sends rows in list order) are easy to get subtly
 * wrong and hard to reach through react-select dropdowns in jsdom. As functions over arrays each rule is one
 * test-table row, and the invariants are property-testable.
 *
 * Nothing here holds state. Functions that may append a row take a `nextKey` supplier so keys stay stable
 * and tests stay deterministic.
 */

/** Fields a volunteer can edit on a row. */
export type BulkRowField = "bookId" | "chapter" | "verse" | "verseEnd";

export interface BulkRow {
  /** Stable React key. Never an index: reorder and delete must not remount the row's selects. */
  key: string;
  bookId: number | null;
  chapter: number | null;
  /** 0 is valid (Psalm titles), so every check on this field is `!== null`, never truthiness. */
  verse: number | null;
  verseEnd: number | null;
  /** Set only by a failed save and cleared by any edit to the row. */
  error: string | null;
}

export type BulkRowPatch = Partial<Pick<BulkRow, BulkRowField>>;

export type RowKind = "blank" | "complete" | "incomplete";

export type EndVerseFocus = { action: "focus-book"; key: string } | { action: "blur" };

export type NextKey = () => string;

export function createBlankRow(key: string): BulkRow {
  return { key, bookId: null, chapter: null, verse: null, verseEnd: null, error: null };
}

/**
 * Blank: nothing set. Complete: Book, Chapter and Verse set (End Verse is optional). Anything else with at
 * least one field set is incomplete and must block saving.
 */
export function classifyRow(row: BulkRow): RowKind {
  if (row.bookId === null && row.chapter === null && row.verse === null && row.verseEnd === null) return "blank";
  if (row.bookId !== null && row.chapter !== null && row.verse !== null) return "complete";
  return "incomplete";
}

function isTrailingBlank(rows: BulkRow[], index: number): boolean {
  const row = rows[index];
  return row !== undefined && index === rows.length - 1 && classifyRow(row) === "blank";
}

/**
 * Keeps the list ending in a blank row so the volunteer never needs an "add row" button. Rows are never
 * removed here: a blank row in the middle, or two blank rows at the end after a clear, are left alone and
 * simply ignored on save.
 */
export function ensureTrailingBlank(rows: BulkRow[], nextKey: NextKey): BulkRow[] {
  const last = rows[rows.length - 1];
  if (last !== undefined && classifyRow(last) === "blank") return rows;
  return [...rows, createBlankRow(nextKey())];
}

/**
 * Merges an edit into one row. A cascade (for example a Book change that clears Chapter) calls the input's
 * onXChange callbacks several times in one event, so this is meant to be used inside a functional setState
 * where each patch lands on the result of the previous one.
 */
export function patchRow(rows: BulkRow[], key: string, patch: BulkRowPatch, nextKey: NextKey): BulkRow[] {
  const patched = rows.map((row) => (row.key === key ? { ...row, ...patch, error: null } : row));
  return ensureTrailingBlank(patched, nextKey);
}

/**
 * Moves a row (same from/to splice as the camera preset reorder). A row can never land below the trailing
 * blank row: that row has no drag handle and cannot move, so the last slot belongs to it. A drop below it
 * is clamped to the slot directly above it.
 */
export function moveRow(rows: BulkRow[], from: number, to: number, nextKey: NextKey): BulkRow[] {
  if (from < 0 || from >= rows.length || to < 0) return rows;
  const hasTrailingBlank = isTrailingBlank(rows, rows.length - 1);
  if (hasTrailingBlank && from === rows.length - 1) return rows;
  const maxIndex = hasTrailingBlank ? rows.length - 2 : rows.length - 1;
  const target = Math.min(to, maxIndex);
  if (target === from) return rows;
  const reordered = [...rows];
  const [moved] = reordered.splice(from, 1);
  if (moved === undefined) return rows;
  reordered.splice(target, 0, moved);
  return ensureTrailingBlank(reordered, nextKey);
}

/** Removes a row by key. The trailing blank row cannot be deleted (the UI has no trash button for it). */
export function deleteRow(rows: BulkRow[], key: string, nextKey: NextKey): BulkRow[] {
  const index = rows.findIndex((row) => row.key === key);
  if (index === -1 || isTrailingBlank(rows, index)) return rows;
  return ensureTrailingBlank(
    rows.filter((row) => row.key !== key),
    nextKey,
  );
}

/** Removes a row that was just saved successfully. Saved rows are complete, so there is no trailing-blank guard. */
export function removeSavedRow(rows: BulkRow[], key: string, nextKey: NextKey): BulkRow[] {
  return ensureTrailingBlank(
    rows.filter((row) => row.key !== key),
    nextKey,
  );
}

/** Marks one row as failed to save. Other rows are untouched. */
export function setRowError(rows: BulkRow[], key: string, error: string): BulkRow[] {
  return rows.map((row) => (row.key === key ? { ...row, error } : row));
}

/**
 * Where focus goes after the volunteer picks (or clears) an End Verse. If the next row's Book is empty the
 * volunteer is rapidly adding references, so focus jumps there with the keyboard open. If the next row is
 * already filled (the volunteer is correcting) nothing would auto-advance, so the keyboard closes to give
 * the list room back.
 */
export function decideEndVerseFocus(rows: BulkRow[], key: string): EndVerseFocus {
  const index = rows.findIndex((row) => row.key === key);
  const next = index === -1 ? undefined : rows[index + 1];
  if (next !== undefined && next.bookId === null) return { action: "focus-book", key: next.key };
  return { action: "blur" };
}

/** Rows with anything entered, complete or not. Drives the Cancel guard (two or more asks first). */
export function countNonBlank(rows: BulkRow[]): number {
  return rows.filter((row) => classifyRow(row) !== "blank").length;
}

/** A row whose required fields are all set. `classifyRow(row) === "complete"` narrows to this. */
export type CompleteRow = BulkRow & { bookId: number; chapter: number; verse: number };

export function isCompleteRow(row: BulkRow): row is CompleteRow {
  return classifyRow(row) === "complete";
}

/** The rows a save sends, in list order. Blank rows are ignored. */
export function getSaveQueue(rows: BulkRow[]): CompleteRow[] {
  return rows.filter(isCompleteRow);
}

/** Builds the existing add-to-library input for a complete row. No auto-dismiss: the dialog has no such option. */
export function toAddInput(row: CompleteRow): AddLowerThirdInput {
  const reference: ScriptureReference = { bookId: row.bookId, chapter: row.chapter, verse: row.verse };
  if (row.verseEnd !== null) reference.verseEnd = row.verseEnd;
  return { type: "Scripture", content: { reference } };
}
