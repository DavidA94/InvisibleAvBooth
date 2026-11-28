# Implementation Tasks — Lower Thirds: Bulk Scripture

Tests are part of each task's definition of done. Unit tests follow the unit or component they cover. The change is frontend-only: no backend, shared-type, or socket-event tasks exist. Requirement numbers refer to `requirements.md` in this spec. Design references are to `design.md`.

Commit rules (`git-interactions.md`): run `npm run ci` from the repo root, redirecting output to a file and reading only the last lines. Mark tasks complete in this file before committing. Commit to `main` with "Written by Kiro, Guided by David" as the last line, then push.

---

## Phase 0: Spike (decides one design question before building on it)

- [ ] 1. Reorder spike (NOT DONE: needs a physical tablet; built on option C, see design.md Risk 1) — build a throwaway page or branch-local story (not committed) that renders 12 plain rows inside the shared `Modal` (`size="small"`) as direct children of `IonReorderGroup`, each with an `IonReorder` handle, on the real dashboard. Drag on a physical tablet and a desktop browser. Record in `design.md` Risk 1:
  - Does the drag work with touch on a `div` row (not `IonItem`)?
  - Which element auto-scrolls when dragging near the edge: the modal body, the dashboard, or nothing?
  - Can a list taller than the modal body be reordered end to end?
  - How does a row dragged over the last row look, and does it snap to the clamped position (Req 5.3)?
  - **Decision gate:** if a tall list cannot be reordered, try option A (nest an `ion-content` with an explicit body height) and record whether auto-scroll and the keyboard behavior are acceptable. If A fails, choose option C (visible rows only) and tell David before continuing. Do not drop reordering without asking.
  - _Requirements: 5.1, 5.2, 5.3_

---

## Phase 1: Pure Logic

- [x] 2. Create `bulkScriptureRows.ts` — `BulkRow`, `RowKind`, `classifyRow`, `createBlankRow`, `ensureTrailingBlank`, `patchRow`, `moveRow` (with the clamp above the trailing blank), `deleteRow`, `removeSavedRow`, `decideEndVerseFocus`, `countNonBlank`, `getSaveQueue`, `toAddInput`. All take a `nextKey` function where they can append a row. No React imports.
  - _Requirements: 4, 5.3, 6.3, 6.4, 7.2, 8.1, 9.1, 10.1–10.3_

- [x] 3. Write unit tests for `bulkScriptureRows.ts`
  - `classifyRow`: `it.each` table covering blank, complete, incomplete, Verse `0` (complete), End Verse only (incomplete), Book only (incomplete).
  - `ensureTrailingBlank`, `patchRow` (error cleared on edit, merged cascades), `deleteRow` (trailing blank is a no-op), nothing removed automatically.
  - `moveRow`: `it.each` for a mid-list move, a drop below the trailing blank (lands above it), a move from the trailing blank (no-op), out-of-range indices.
  - `decideEndVerseFocus`: `it.each` for next row blank, next Book filled, no next row.
  - `toAddInput`: `verseEnd` included only when set; no `autoDismissMs`.
  - fast-check property: after any generated sequence of patch, move, and delete operations the last row is blank.
  - _Requirements: 4, 5.3, 6, 7.2, 8.1, 10.3_

- [x] 4. Create `runBulkSave.ts` — `runBulkSave(queue, send, callbacks, timeoutMs)` with `SAVE_ROW_TIMEOUT_MS = 10_000`. Sequential sends, stop at the first failure, rejection mapped to "Could not save", no acknowledgement within the limit mapped to "Timed out" (late reply ignored, timer cleared when the send settles first), `isCancelled` checked before every send.
  - _Requirements: 10.3, 10.5, 10.6_

- [x] 5. Write unit tests for `runBulkSave.ts` (fake `send`, fake timers)
  - Sends in queue order and never starts a send before the previous one resolves.
  - `onRowStart` positions and total; `onRowSaved` per success; `done` after the last.
  - Stops at the first `success: false` and returns the row key and the backend message; falls back to "Could not save" for an empty message.
  - Rejection, timeout (and late reply ignored), and cancellation.
  - fast-check property: for any queue length n and failure index f (or none), exactly the first min(f + 1, n) rows are sent, in order.
  - _Requirements: 10.3, 10.5, 10.6, 10.7_

---

## Phase 2: Shared Scripture Input

- [x] 6. Extend `ScriptureReferenceInput` — add `layout` (`"default"` | `"inline"` | `"stacked"`), `disabled`, a `ref` handle (`focusBook`, `blur`) via `useImperativeHandle`, a `bookRef`, and `onVerseEndChosen` called as the last statement of `handleVerseEndChange` (after the swap logic). Build the four fields once and arrange them per layout. The default layout's rendered output must not change. Add the `scripture-input-inline`, `scripture-field-book`, `scripture-field-number`, and `scripture-input-stacked` classes to the CSS.
  - _Requirements: 3.1, 3.2, 3.7, 7.2, 7.5, 10.8_

- [x] 7. Write unit tests for the `ScriptureReferenceInput` changes — default layout unchanged (existing tests stay green), inline and stacked arrangements and field order, `disabled` disables all four selects, `focusBook` and `blur` through the ref, `onVerseEndChosen` fires on select and on clear and fires after an End Verse < Verse swap. Use the `react-select` mock pattern from `testing.md`.
  - _Requirements: 3, 7_

---

## Phase 3: Row and Dialog Components

- [x] 8. Add `TEST_ID_BULK_SCRIPTURE_*` constants to `constants/testIds.ts` — dialog, rows container, row, drag handle, trash button, status badge, row error, footer hint, progress text, Save, Cancel. Full words only, no abbreviations.
  - _Requirements: 12.2_

- [x] 9. Create `BulkScriptureRow` and `BulkScriptureDialog.css` — row layout classes (`bulk-row`, `-wide`, `-narrow`, icons column, status badge, row error), handle and trash placement per layout (trash on the right in wide, on the left under the handle in narrow, neither on the trailing blank row), `data-state` values (`saving`, `failed`, `incomplete`, `incomplete-editing`, `complete`, `blank`), danger border and warning/spinner badge, focus tracking with `relatedTarget`, `aria-label`s ("Reorder reference N", "Delete reference N"), `scrollIntoView` with optional chaining when saving. Keep the `ScriptureReferenceInput` at the same position in the JSX in both layouts so a layout change does not remount the selects.
  - _Requirements: 3, 5.1, 6.1, 6.2, 8.2, 8.4, 10.7, 12_

- [x] 10. Write component tests for `BulkScriptureRow` — handle and trash absent on the trailing blank row, trash position by layout, `data-state` for each case, error badge hidden while the row has focus and shown after focus leaves, failed row shows its message and keeps its border until edited, spinner while saving, focus handoff between rows does not clear the new row's focus state. Import `../../test/ionicMocks`.
  - _Requirements: 3, 6, 8_

- [x] 11. Create `BulkScriptureDialog` — `Modal size="small"`, header "Add Bulk Scripture", footer with status area (progress or hint), Cancel and Save, `IonReorderGroup` (disabled while saving) wrapping the rows, `useResizeObserver` plus `remToPx(BULK_WIDE_MIN_WIDTH_REM)` for the layout (width 0 counts as narrow), first-row `autoFocus`, `requestClose` shared by Modal `onClose` and Cancel with the `ConfirmationModal` guard ("Keep editing" / "Discard", count in the text), `handleReorder` (calls `complete()` with no argument, then `moveRow`), `handleVerseEndChosen` (synchronous focus or blur through the handle map), `handleSave` with `runningRef` and an unmount `cancelledRef`, lock while saving, unlock on failure, close on done, `data-state="idle" | "saving"`. Based on the outcome of task 1, apply option A or C. One `INFO` log entry per Save Run outcome (counts only, no reference text).
  - _Requirements: 2, 3.4, 3.5, 4, 5, 6, 7, 8.5, 8.6, 9, 10, 11_

- [x] 12. Write component tests for `BulkScriptureDialog` — stub `ScriptureReferenceInput` with a minimal fake that exposes a button per field; mock `IonReorderGroup` to expose a trigger for `onIonItemReorder`; mock `useResizeObserver`.
  - One blank row on open; a blank row is appended when the last row is first edited; blank rows in the middle are ignored; delete and the invariant afterwards.
  - Reorder, including a drop below the trailing blank row.
  - Save disabled with an incomplete row, with the hint "N rows need attention" counting only unfocused incomplete rows; Save disabled with zero complete rows; Save enabled with complete plus blank rows.
  - Cancel guard: 0 or 1 non-blank rows close immediately; 2 or more show the confirmation (Keep editing returns with rows intact; Discard closes both); backdrop path behaves the same; the guard counts leftover rows after a failed save.
  - Save success: commands sent in order with `type: "Scripture"` and no `autoDismissMs`; rows removed as they succeed; dialog closes at the end.
  - Save failure at row k: later rows never sent; earlier rows removed; failed row shows the message; everything unlocks; Save again resumes from the failed row.
  - While saving: "Saving x of y" text, spinner on the active row, Save, Cancel, fields, handles, and trash disabled, backdrop and Escape do nothing.
  - End Verse selection: focuses the next row's Book when it is empty; blurs when it is filled.
  - Layout: wide vs narrow from the mocked width.
  - Import `../../test/ionicMocks`.
  - _Requirements: 2–11_

---

## Phase 4: Add Menu and Widget Integration

- [x] 13. Update `AddLowerThirdMenu` and `LowerThirdWidget` — export `AddMenuSelection = LowerThirdType | "BulkScripture"`, add the "Bulk Scripture" option last (test id `…-BulkScripture`), change `addType` state to `AddMenuSelection | null`, render `BulkScriptureDialog` (passing `sendCommand` and an `onClose` that clears `addType`) for the new selection and `AddLowerThirdDialog` for the rest. In `LowerThirdWidget.css`, set `.lt-add-option` to `font-size: 1rem` with `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`, remove `size="small"` from the Add button and set `.lt-add-button { font-size: 1rem }`.
  - _Requirements: 1_

- [x] 14. Update `AddLowerThirdMenu.test.tsx` and `LowerThirdWidget.test.tsx` — four options in order; keyboard Up/Down wraps across four; selecting Bulk Scripture opens the bulk dialog and not the single-item dialog; the existing add flows still pass.
  - _Requirements: 1, 12.6_

---

## Phase 5: End-to-End and Layout Verification

- [x] 15. Playwright flow `lower-third-bulk-scripture.spec.ts` — following `lower-third-widget.spec.ts` for the socket mock, with payload factories and shared route handlers for the add-to-library success and failure results (`testing.md`).
  1. Open from the menu; enter three references using the keyboard flow, including the End Verse jump to the next row's Book; a trailing blank row appears each time.
  2. Reorder by dragging a handle and delete with the trash; after Save the mock received the `add-to-library` commands in on-screen order. If Ionic's gesture is unreliable under Playwright, keep the unit coverage, mark this step with a comment, and note the manual tablet check in the task notes.
  3. Cancel guard with one and with two filled rows.
  4. Save where the third of four rows fails: rows 1 and 2 are gone, row 3 shows its message, row 4 untouched, controls unlocked.
  5. Layout: stacked with icons on the left at `small-portrait`; one line with the trash on the right at `large-landscape`; no horizontal overflow at a width just above the threshold. If it overflows, raise `BULK_WIDE_MIN_WIDTH_REM` and record the measured value in `design.md`.
  6. Add menu: "Title + Subtitle" at `1rem` is not truncated, and the four-option menu is not clipped by the widget on the smallest grid. If clipped, adjust the dropdown and record the fix in `design.md`.
  - _Requirements: 1, 3, 5, 7, 9, 10_

- [ ] 16. Manual tablet check (NOT DONE: needs a physical tablet) — on a physical tablet: the keyboard flow (Book through End Verse, jump to the next row's Book, keyboard closing when the next row is filled), drag reorder including a drop below the blank row, and the saving spinner. Record what was checked in the task notes.
  - _Requirements: 5, 7, 10.7_

---

## Phase 6: Documentation and Finish

- [x] 17. Update documentation — `design.md` with the spike result, the final `BULK_WIDE_MIN_WIDTH_REM`, and any menu fix; add this spec's Bulk Scripture note to the `lower-thirds` spec's `design.md` only if it describes the Add menu or dialog (grep first). No steering changes are expected. If any code and spec disagree after implementation, fix the spec in the same commit (`AGENTS.md`).
  - _Requirements: 12_

- [x] 18. Checkpoint — run `npm run ci` from the repo root with output redirected to a file and read the last lines. Lint, format check, build, and `test:coverage` must all pass, with the new files above the 90% line/statement and 85% branch thresholds. Mark all tasks above complete in this file, commit to `main` with "Written by Kiro, Guided by David" as the last line, and push.
  - _Requirements: 12_
