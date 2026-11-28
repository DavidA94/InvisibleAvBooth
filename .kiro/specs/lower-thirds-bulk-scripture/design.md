# Design Document — Lower Thirds: Bulk Scripture

## Overview

Bulk Scripture is a frontend-only enhancement. It adds a fourth option to the Lower Thirds Add menu that opens a dialog of scripture Entry Rows. **Save** sends each Complete Row to the backend with the existing `add-to-library` command, one at a time and in order.

No backend, shared-type, or socket-event changes are needed. The design has four parts:

1. **A pure row-list module** (`bulkScriptureRows.ts`) holding all the rules: classification, the trailing-blank invariant, reorder, delete, and the End Verse focus decision. It has no React in it, so it is unit and property testable.
2. **A pure save runner** (`runBulkSave.ts`) that sends rows sequentially, stops at the first failure, and enforces the 10-second acknowledgement limit.
3. **The dialog and row components** (`BulkScriptureDialog`, `BulkScriptureRow`) that wire those two modules to the UI.
4. **Three small changes to existing code:** `ScriptureReferenceInput` (layout modes, disabled, imperative focus, End Verse callback), `AddLowerThirdMenu` (fourth option, text size), and `LowerThirdWidget` (opens the new dialog).

Requirement numbers below refer to `requirements.md` in this spec.

---

## Architecture

```
LowerThirdWidget
├── AddLowerThirdMenu ── onSelect(AddMenuSelection) ─┐
├── AddLowerThirdDialog   (type = Title | TitleSubtitle | Scripture)   unchanged
└── BulkScriptureDialog   (selection === "BulkScripture")              new
      props: sendCommand, onClose
      ├── Modal (size "small")
      │     body:  IonReorderGroup
      │              └── BulkScriptureRow × N
      │                    ├── IonReorder (handle)          not on trailing blank row
      │                    ├── ScriptureReferenceInput      layout "inline" | "stacked"
      │                    └── trash IonButton              not on trailing blank row
      │     footer: status area (hint / "Saving 3 of 8…") · Cancel · Save
      └── ConfirmationModal   (Cancel guard)

bulkScriptureRows.ts   pure: rules for the row list
runBulkSave.ts         pure async: sequential send, stop at first failure, timeout
```

**Why a pure module plus a thin dialog.** `testing.md` says hard-to-test code means the code is too complicated. The interesting behavior here (invariant after every edit, order of sends, where a failure stops) is easy to get subtly wrong and hard to reach through react-select dropdowns in jsdom. In pure functions, each rule is one `it.each` row, and the two key properties are fast-check properties.

**Why `sendCommand` is a prop.** The dialog receives `sendCommand` from the widget (which already calls `useLowerThirdState()`), the same way the widget passes handlers to `AddLowerThirdDialog`. That keeps the dialog free of socket details and lets tests pass a fake.

### File list

| File                                                                    | Change                                                                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `components/lower-thirds/bulkScriptureRows.ts` (+ `.test.ts`)           | new, pure rules                                                                                             |
| `components/lower-thirds/runBulkSave.ts` (+ `.test.ts`)                 | new, pure async runner                                                                                      |
| `components/lower-thirds/BulkScriptureDialog.tsx` (+ `.test.tsx`)       | new                                                                                                         |
| `components/lower-thirds/BulkScriptureRow.tsx` (+ `.test.tsx`)          | new                                                                                                         |
| `components/lower-thirds/BulkScriptureDialog.css`                       | new, imported by the dialog                                                                                 |
| `components/scripture/ScriptureReferenceInput.tsx` (+ test)             | add `layout`, `disabled`, `ref` handle, `onVerseEndChosen`                                                  |
| `components/lower-thirds/AddLowerThirdMenu.tsx` (+ test)                | add `BulkScripture` option; export `AddMenuSelection`                                                       |
| `components/lower-thirds/LowerThirdWidget.tsx` / `.css` (+ test)        | `addType` becomes `AddMenuSelection \| null`; render the new dialog; `.lt-add-option` and Add button `1rem` |
| `constants/testIds.ts`                                                  | new `TEST_ID_BULK_SCRIPTURE_*` constants                                                                    |
| `playwright/e2e/lower-third-bulk-scripture.spec.ts` (+ fixtures/routes) | new                                                                                                         |
| `.kiro/specs/lower-thirds/requirements.md`                              | Req 5.10 (done)                                                                                             |

---

## Data Model (frontend only)

```ts
// bulkScriptureRows.ts
export interface BulkRow {
  key: string; // stable React key, from a counter in the dialog (not an index: reorder and delete must not remount selects)
  bookId: number | null;
  chapter: number | null;
  verse: number | null; // 0 is valid (Psalm titles): always test `!== null`, never truthiness
  verseEnd: number | null;
  error: string | null; // set only by a failed save, cleared by any edit to the row
}

export type RowKind = "blank" | "complete" | "incomplete";
```

`BulkRow` fields map one-to-one to `ScriptureReference` (`bookId`, `chapter`, `verse`, `verseEnd?`), so building the command input is a direct copy and `verseEnd` is included only when not null.

### Pure functions (`bulkScriptureRows.ts`)

| Function                                         | Behavior                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `classifyRow(row): RowKind`                      | `blank` if all four fields are null; `complete` if book, chapter, verse are not null; otherwise `incomplete`. Req 8.1.                                                                                                                                                                                                                                                     |
| `createBlankRow(key): BulkRow`                   | All fields null, `error: null`.                                                                                                                                                                                                                                                                                                                                            |
| `ensureTrailingBlank(rows, nextKey): BulkRow[]`  | Returns `rows` unchanged if the last row is blank, otherwise `[...rows, createBlankRow(nextKey())]`. Also handles an empty list. Never removes rows (Req 4.3). Req 4.1.                                                                                                                                                                                                    |
| `patchRow(rows, key, patch, nextKey): BulkRow[]` | Merges `patch` into the row, sets `error: null`, then `ensureTrailingBlank`. Used with the functional `setRows` form so the several `onXChange` calls one cascade makes in a single event merge correctly instead of overwriting each other.                                                                                                                               |
| `moveRow(rows, from, to, nextKey): BulkRow[]`    | Splice move (same `fromIdx`/`toIdx` approach as `CameraDeviceForm.handleDragDrop`), then `ensureTrailingBlank`. The target index is clamped to `rows.length - 2` when the last row is blank, so nothing can land below the Trailing Blank Row (Req 5.3). No-op when `from === to` after clamping, when `from` is the trailing blank row, or when an index is out of range. |
| `deleteRow(rows, key, nextKey): BulkRow[]`       | Removes the row, then `ensureTrailingBlank`. Does nothing for the trailing blank row (the UI does not show its trash button, this is defense in depth).                                                                                                                                                                                                                    |
| `removeSavedRow(rows, key, nextKey): BulkRow[]`  | Same as delete, used by the save runner callback.                                                                                                                                                                                                                                                                                                                          |
| `decideEndVerseFocus(rows, key): EndVerseFocus`  | `{ action: "focus-book", key: nextKey }` if a row follows `key` and its `bookId` is null; otherwise `{ action: "blur" }`. Req 7.2.                                                                                                                                                                                                                                         |
| `countNonBlank(rows): number`                    | Complete + incomplete rows. Drives the Cancel guard (Req 9.1) and the confirmation text.                                                                                                                                                                                                                                                                                   |
| `getSaveQueue(rows): BulkRow[]`                  | The complete rows in list order. Req 10.1–10.2.                                                                                                                                                                                                                                                                                                                            |
| `toAddInput(row): AddLowerThirdInput`            | `{ type: "Scripture", content: { reference } }` with `verseEnd` only when set. No `autoDismissMs`. Req 10.3.                                                                                                                                                                                                                                                               |

`nextKey` is a `() => string` supplied by the dialog (`useRef` counter, `` `row-${n++}` ``). Passing it in keeps the module free of hidden state and makes tests deterministic.

**`decideEndVerseFocus` and the blank-next-row case.** The decision looks at the next row's `bookId` only. It does not look at the other fields. A row with a Book already chosen is "filled" for this purpose (Req 7.2.2 says the next row's Book is filled). Chapter or Verse on a row with no Book cannot exist: the Book cascade clears them. If a user selects End Verse in a row that was blank (the End Verse field is picked first), the trailing blank row is appended by that same state update and is not mounted yet when the handler runs, so the decision sees no next row and blurs. That is acceptable because the row is incomplete anyway.

### Save runner (`runBulkSave.ts`)

```ts
export const SAVE_ROW_TIMEOUT_MS = 10_000;

export interface BulkSaveCallbacks {
  onRowStart(row: BulkRow, position: number, total: number): void; // position is 1-based
  onRowSaved(row: BulkRow): void;
  isCancelled(): boolean; // dialog unmounted: stop sending
}

export type BulkSaveResult = { status: "done" } | { status: "failed"; key: string; message: string } | { status: "cancelled" };

export async function runBulkSave(
  queue: BulkRow[],
  send: (command: LowerThirdCommand) => Promise<CommandResult>,
  callbacks: BulkSaveCallbacks,
  timeoutMs: number = SAVE_ROW_TIMEOUT_MS,
): Promise<BulkSaveResult>;
```

Algorithm, per row in order:

1. If `isCancelled()`, return `cancelled`.
2. `onRowStart(row, i + 1, queue.length)`.
3. `await Promise.race([send({ type: "add-to-library", input: toAddInput(row) }), timeout])`. The timeout promise resolves to `{ success: false, error: "Timed out" }`. A rejection from `send` is caught and mapped to `{ success: false, error: "Could not save" }`. The timer is cleared when `send` settles first.
4. If `success`, `onRowSaved(row)` and continue. Otherwise return `{ status: "failed", key, message }` immediately (stop at first failure, Req 10.6). The message is the backend's `error` string, or "Could not save" when empty.
5. After the last row, return `done`.

**Why a timeout wrapper rather than changing `useLowerThirdState.sendCommand`.** That hook is used by every widget action, and changing its failure semantics is outside this feature. `sendCommand` as written resolves only when the socket acknowledges, so a dropped connection mid-run would hang the dialog in its locked state. The wrapper confines the fix to this feature.

**Duplicate risk from the timeout.** When the socket is disconnected, Socket.io buffers the emit and sends it on reconnect. A row that timed out can therefore still reach the backend later, and the volunteer's retry would add a second copy. Requirement 10.11 accepts this; the runner does not try to cancel a buffered emit.

---

## Components

### `BulkScriptureDialog`

```ts
interface BulkScriptureDialogProps {
  sendCommand: (command: LowerThirdCommand) => Promise<CommandResult>;
  onClose: () => void;
}
```

State and refs:

| Name                          | Kind          | Purpose                                                                                                                     |
| ----------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `rows: BulkRow[]`             | `useState`    | Starts as one blank row. All updates go through the pure functions inside `setRows((previous) => …)`.                       |
| `keyCounter`                  | `useRef`      | Source for `nextKey`.                                                                                                       |
| `initialKey`                  | `useRef`      | Key of the first row; only that row's Book gets `autoFocus` (Req 2.4).                                                      |
| `focusedKey: string \| null`  | `useState`    | Row that currently contains focus. Used for Req 8.4 and the hint count.                                                     |
| `save: SaveStatus`            | `useState`    | `{ status: "idle" }` or `{ status: "saving", savingKey, position, total }`.                                                 |
| `confirmDiscardOpen: boolean` | `useState`    | Shows the Cancel-guard `ConfirmationModal`.                                                                                 |
| `rowHandles`                  | `useRef<Map>` | `key → ScriptureReferenceInputHandle`, for the focus and blur calls in Req 7. Entries are set and removed by ref callbacks. |
| `cancelledRef`                | `useRef`      | Set in an unmount effect cleanup; read by `runBulkSave` via `isCancelled`.                                                  |
| `runningRef`                  | `useRef`      | Prevents a second Save Run from starting on a double tap before React re-renders the disabled button.                       |
| `rowsContainerRef`            | `useRef`      | Element measured for layout selection.                                                                                      |

Derived values (computed each render, cheap for tens of rows):

- `kinds`: `classifyRow` per row.
- `incompleteCount`, `hasIncomplete`, `completeCount`.
- `attentionCount`: incomplete rows whose key is not `focusedKey` (drives the footer hint, Req 8.6).
- `canSave`: `save.status === "idle" && !hasIncomplete && completeCount > 0` (Req 8.5).
- `layout`: `"wide"` when `useResizeObserver(rowsContainerRef) >= remToPx(BULK_WIDE_MIN_WIDTH_REM)`, else `"narrow"`. Width `0` (before the first observation) counts as narrow, because stacked rows never overflow a small screen, while wide rows would. `remToPx` is called during render, not at module load, per `rem.ts`.

Handlers:

- `handleSave()`: guard with `runningRef`; build the queue with `getSaveQueue(rows)`; set `save` to saving; `await runBulkSave(queue, sendCommand, callbacks)`.
  - `onRowStart` sets `savingKey`, `position`, `total` (`total` is the queue length at the start of the run).
  - `onRowSaved` does `setRows((previous) => removeSavedRow(previous, key, nextKey))`.
  - On `done`: `onClose()` (bypasses the guard: rows left are only blanks).
  - On `failed`: `setRows` to set `error` on the failing row, `save` back to idle. Everything unlocks (Req 10.9).
  - On `cancelled`: do nothing (the dialog is gone).
  - A `finally` clears `runningRef`.
- `requestClose()`: if `save.status === "saving"` do nothing. Else if `countNonBlank(rows) >= 2`, open the confirmation. Else `onClose()`. This one function is passed to `Modal.onClose` and to the **Cancel** button, so every close path takes the same guard (Req 9.1).
- `handleReorder(event)`: read `from` and `to`, call `event.detail.complete()` with no argument (Ionic then leaves DOM order to React), then `setRows((previous) => moveRow(previous, from, to, nextKey))`. Same pattern as `CameraDeviceForm`.
- `handleVerseEndChosen(key)`: runs inside the End Verse change handler (a user gesture), so focus and blur calls are synchronous (Req 7.5). It calls `decideEndVerseFocus(rows, key)`, then `rowHandles.get(nextKey)?.focusBook()` or `rowHandles.get(key)?.blur()`. It uses the `rows` value from the current render. React flushes discrete-event updates before the next event, so that value is current whenever the user picks End Verse.

The dialog marks itself `data-state="idle" | "saving"` (Req 12.2).

Footer layout: `[status area]  [Cancel] [Save]`. The status area shows, in priority order: the progress text while saving ("Saving 3 of 8…" with a small `IonSpinner`, `aria-live="polite"`), else the attention hint ("2 rows need attention", singular for 1), else nothing.

**Why `Modal size="small"`.** `modal-size-large` is 80% of the viewport (about 70rem on a large landscape grid), which would stretch four selects across a very wide row. `small` is 50% on large screens and 95% below 1200px, which gives a body between about 19rem (smallest phone grid) and about 35rem or more elsewhere. This is also the size the existing Add dialog uses.

**`Modal` behavior to be aware of.** The Modal's container stops `keydown` propagation, so Escape reaches `onClose` only when the backdrop itself has focus. That is existing behavior and this feature does not change it. `Modal` renders inline, not in a portal, so the `ConfirmationModal` rendered after it in the same parent stacks above it (both use `z-index: 9999`, later sibling wins). react-select dropdown menus portal to `document.body` at `z-index: 10100`, above both.

### `BulkScriptureRow`

```ts
interface BulkScriptureRowProps {
  row: BulkRow;
  index: number; // for accessible names only
  kind: RowKind;
  isTrailingBlank: boolean;
  layout: "wide" | "narrow";
  isSaving: boolean; // this row is the one currently being sent
  isLocked: boolean; // any save in progress
  isFocused: boolean;
  autoFocus: boolean;
  onPatch: (patch: Partial<Pick<BulkRow, "bookId" | "chapter" | "verse" | "verseEnd">>) => void;
  onDelete: () => void;
  onVerseEndChosen: () => void;
  onFocusWithin: () => void;
  onBlurWithin: () => void;
  registerHandle: (handle: ScriptureReferenceInputHandle | null) => void;
}
```

Structure (JSX order matters, see "Layout switching without remounting" below):

```tsx
<div className={`bulk-row bulk-row-${layout}`} data-testid=… data-state={rowState} onFocus=… onBlur=…>
  <div className="bulk-row-icons">
    {!isTrailingBlank && <IonReorder />}                        {/* handle */}
    {!isTrailingBlank && layout === "narrow" && trashButton}    {/* left column in narrow */}
  </div>
  <ScriptureReferenceInput layout={layout === "wide" ? "inline" : "stacked"} … />
  {!isTrailingBlank && layout === "wide" && trashButton}        {/* right edge in wide */}
  {statusBadge}
  {row.error && <div role="alert" className="bulk-row-error">{row.error}</div>}
</div>
```

- **Row state** (`data-state`): `"saving"` when `isSaving`; `"failed"` when `row.error`; else `kind` (`blank` | `complete` | `incomplete`).
- **Error indicator** (Req 8.2, 8.4): the row has a `color-danger` border when `kind === "incomplete" && !isFocused`, or when `row.error` is set (a failed row is not "being edited" until the volunteer touches it, and the failure must stay visible; any edit clears `error` through `patchRow`).
- **Status badge**: a small element straddling the row's top-right border (absolutely positioned, `pointer-events: none`, about 1.25rem). It shows an `IonSpinner` while `isSaving`, or a warning icon (Ionicons `warning`, accessible name "Reference N is incomplete" or "Reference N could not be saved") when the danger border is showing. Straddling the border means it takes no layout space and does not overlap the fields or trash button in either layout.
- **Trash button**: `IonButton fill="clear" color="danger"` with the Ionicons `trash-outline` icon, `aria-label="Delete reference N"`, 2.5rem × 2.5rem, `disabled={isLocked}`.
- **Drag handle**: `IonReorder` (the Ionic default icon, as on the preset lists) with `aria-label="Reorder reference N"`. It is a direct, always-visible element of non-trailing rows; the whole `IonReorderGroup` is `disabled` while saving, which disables the gesture.
- **Focus tracking** (Req 8.4): React's `onFocus` and `onBlur` bubble. `onFocus` calls `onFocusWithin`. `onBlur` calls `onBlurWithin` only when `event.relatedTarget` is not inside the row element. The dialog clears `focusedKey` only if it still equals this row's key, so a focus move from row A to row B (blur A fires before focus B) cannot wipe B's focus state.
- When `isSaving`, the row calls `scrollIntoView({ block: "nearest" })` on itself in an effect, with optional chaining because jsdom does not implement it.
- The row is rendered as a direct child of `IonReorderGroup`. Ionic finds the dragged item by walking from the handle up to the group's direct child, so a plain `div` works as an item (the preset lists use `IonItem`).

### Layout switching without remounting (Req 3)

The selects must not remount when the layout changes (rotation, or a window resize), or the open keyboard and focus would be lost. React preserves element identity by position in the children array, so the conditional pieces use `cond && element` placeholders and `ScriptureReferenceInput` keeps the same slot in both layouts. Only `layout` and class names change.

Threshold: `BULK_WIDE_MIN_WIDTH_REM = 39`. The wide row's minimum content is: handle 2.5 + trash 2.5 + Book 9 + three numeric selects at 7 each (21) + five 0.5 gaps (2.5) = 37.5rem, plus row padding and border (about 1.1rem). The numeric minimum was measured in Chromium: a two-digit value with the clear X and chevron wraps onto two lines below about 6rem and fits from 6rem up, so 7rem leaves room for three digits (Psalm 119:176). A Playwright layout check confirms nothing overflows and every field stays on one line at the widths it samples. Measured widths by grid type: the modal body is about 19rem on `small-portrait` (narrow), about 38rem on `large-portrait` (wide), about 50rem on `small-landscape` (wide), and about 35rem or more on `large-landscape` (wide).

### `ScriptureReferenceInput` changes

The component keeps its default rendering exactly as is; the single-Scripture Add and Edit dialogs and the session manifest use it. New optional props:

```ts
type ScriptureInputLayout = "default" | "inline" | "stacked";

export interface ScriptureReferenceInputHandle {
  focusBook(): void;
  blur(): void; // blurs whichever of the four selects has focus
}

interface ScriptureReferenceInputProps {
  // …existing props…
  layout?: ScriptureInputLayout; // default "default"
  disabled?: boolean; // passed to every Select as isDisabled
  ref?: Ref<ScriptureReferenceInputHandle>; // React 19: ref is a normal prop on function components
  onVerseEndChosen?: () => void; // called at the end of handleVerseEndChange, in the same event
}
```

Implementation notes:

- The four `Select` elements are built once as local constants (`bookField`, `chapterField`, `verseField`, `verseEndField`) and then arranged by `layout`:
  - `default`: `<>{bookField}<div className="manifest-scripture-row">{chapter}{verse}{end}</div></>`, identical to today.
  - `inline`: `<div className="scripture-input-inline">` with the four fields in one line. The Book wrapper gets `scripture-field-book` (`flex: 1 1 0; min-width: 9rem`, so Book takes what the numeric fields leave); each numeric wrapper gets `scripture-field-number` (`flex: 0 1 8rem; min-width: 7rem`). `min-width` values are what `BULK_WIDE_MIN_WIDTH_REM` is derived from.
  - `stacked`: `<div className="layout-column gap-standard">` with the four fields full width, each on its own line, in the order Book, Chapter, Verse, End Verse.
- A `bookRef` is added next to the existing three refs. `useImperativeHandle` exposes `focusBook` (`bookRef.current?.focus()`) and `blur` (`blur()` on all four refs; react-select's `SelectInstance.blur()` is a no-op on selects that are not focused).
- `handleVerseEndChange` calls `onVerseEndChosen?.()` as its last statement, after the existing swap logic. `nextFieldToFocus` is unchanged: End Verse has no next field within a row (`NEXT_FIELD.verseEnd === null`), so within-row auto-advance stops there, and the cross-row jump is the dialog's job. The existing cascade functions are reused as they are, so End Verse < Verse still swaps and is never an error (Req 8.3).
- The existing `autoFocus` prop still maps to the Book select's `autoFocus`.
- New tests cover that the default layout renders identically (existing tests keep passing) and the new props.

### `AddLowerThirdMenu` and `LowerThirdWidget`

```ts
export type AddMenuSelection = LowerThirdType | "BulkScripture";
```

- `OPTIONS` gains `{ type: "BulkScripture", label: "Bulk Scripture" }` as the last entry. `onSelect` takes `AddMenuSelection`. Test ids stay `${TEST_ID_LOWER_THIRD_ADD_OPTION}-${type}`, giving `…-BulkScripture`.
- `LowerThirdWidget`: `addType` becomes `useState<AddMenuSelection | null>(null)`. Rendering becomes:
  `addType === "BulkScripture" ? <BulkScriptureDialog sendCommand={sendCommand} onClose={() => setAddType(null)} /> : addType && <AddLowerThirdDialog type={addType} … />`.
  TypeScript narrows `addType` to `LowerThirdType` in the second branch.
- Text size (Req 1.3): `.lt-add-option { font-size: 1rem }`. For the **Add** button, remove `size="small"` and set `.lt-add-button { font-size: 1rem }`. Reason: Ionic's small button sets its own smaller font size on the host, and `size` also controls its padding and height; setting `font-size` in an outer class overrides it, and the 2.75rem minimum height already comes from `.lt-add-area ion-button::part(native)`.
- Fit check (Req 1.4): "Title + Subtitle" at `1rem` in a menu as wide as the widget must stay on one line on the narrowest widget width. `.lt-add-option` gets `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` as a backstop so it never wraps and changes row heights; the Playwright check confirms nothing is actually truncated.
- Menu height: four options at 2.75rem plus gaps is about 12rem, one row taller than before. The dropdown opens upward and is absolutely positioned, so the Playwright check must also confirm it is not clipped by the widget on the smallest grid.

---

## CSS (`BulkScriptureDialog.css`)

All values are rem and theme tokens; no inline styles (the one case where a JS-computed value would be needed does not occur, since layout is chosen by class).

```css
.bulk-rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-control-gap);
}

.bulk-row {
  position: relative; /* anchors the status badge */
  display: flex;
  flex-wrap: wrap; /* lets .bulk-row-error drop to its own line */
  gap: 0.5rem;
  padding: 0.5rem;
  border: 1px solid var(--color-border);
  border-radius: 0.375rem;
  background: var(--color-surface);
}
.bulk-row-wide {
  flex-direction: row;
  align-items: center;
}
.bulk-row-narrow {
  flex-direction: row;
  align-items: flex-start;
} /* icon column | stacked fields */
.bulk-row-narrow > .scripture-input-stacked {
  flex: 1;
  min-width: 0;
}
.bulk-row-icons {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
} /* in wide, only the handle is in it */
.bulk-row[data-state="incomplete"],
.bulk-row[data-state="failed"] {
  border-color: var(--color-danger);
}
.bulk-row-status {
  position: absolute;
  top: 0;
  right: 0;
  transform: translate(50%, -50%);
  pointer-events: none;
}
.bulk-row-error {
  flex-basis: 100%;
  color: var(--color-danger);
  font-size: 0.875rem;
}

.scripture-input-inline {
  display: flex;
  flex: 1;
  gap: 0.5rem;
  min-width: 0;
}
.scripture-field-book {
  flex: 1 1 0;
  min-width: 9rem;
}
.scripture-field-number {
  flex: 0 1 8rem;
  min-width: 7rem;
}
```

Notes:

- `.bulk-row-error` sits in a wrapping flex row (`flex-wrap: wrap` on `.bulk-row`) so the message drops under the fields with `flex-basis: 100%`.
- The incomplete border is applied by `data-state`, which already encodes "incomplete and not focused" (see Row states below).
- The `stacked` layout of `ScriptureReferenceInput` renders `<div className="scripture-input-stacked layout-column gap-standard">`, so the `.bulk-row-narrow > .scripture-input-stacked` rule above has a class to match.
- The 0.375rem radius, `--color-*` tokens, and `--space-control-gap` match existing components.

### Row states

`data-state` values for a row, in priority order: `saving`, `failed`, `incomplete` (incomplete **and** not focused), `complete`, `blank`. A focused incomplete row reports `incomplete-editing`, which has no error styling (Req 8.4). Tests assert on these values.

---

## Focus and Keyboard Flow (Req 7)

1. Dialog opens → first row's Book `autoFocus` → Book picked → existing auto-advance to Chapter → Verse → End Verse (only when the next field is empty).
2. User picks an End Verse value (or clears it) → `onVerseEndChosen` → `decideEndVerseFocus`:
   - Next row exists and its Book is empty → `focusBook()` on it, keyboard stays open, the browser scrolls the field into view, and `Modal`'s existing `visualViewport` resize handler also scrolls the focused input to center when the keyboard opens.
   - Otherwise → `blur()`, keyboard closes.
3. Enter, Next, and Tab are not intercepted. To skip End Verse, the volunteer taps the next row's Book or uses the keyboard's own Next.
4. All focus calls are synchronous inside the select's change event (iPadOS requires focus inside a user gesture to keep the keyboard).

---

## Error Handling

| Situation                                       | Behavior                                                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Incomplete rows                                 | Red border plus warning badge (not while focused); footer hint "N rows need attention"; Save disabled.                                       |
| Backend returns `success: false`                | Run stops. Failed row keeps its place, shows the backend's message under the row, border and badge stay until the row is edited or re-saved. |
| `sendCommand` rejects                           | Treated as failure, message "Could not save".                                                                                                |
| No acknowledgement within 10 s                  | Treated as failure, message "Timed out". Late reply ignored.                                                                                 |
| `!socket` (disconnected)                        | `sendCommand` resolves `{ success: false, error: "Not connected" }`; shown as the row's message.                                             |
| Dialog unmounted mid-run (dashboard navigation) | `cancelledRef` set; runner stops before the next send. Rows already saved stay in the Library.                                               |
| Save pressed twice quickly                      | `runningRef` ignores the second press.                                                                                                       |
| After a failure                                 | Everything unlocks. Pressing Save again runs over the remaining Complete Rows, including the failed one, with a new "x of y" total.          |

Logging: the frontend logger forwards to the backend log (`logging.md`). The dialog logs one `INFO` entry per Save Run outcome (rows saved, failed row index and message if any). It logs no reference contents beyond counts. `userId` is attached by the existing logger.

---

## Testing Strategy

Follows `testing.md`: tests are part of done; coverage thresholds (90% lines/statements, 85% branches) apply to the new files.

### Unit (Vitest)

- **`bulkScriptureRows.test.ts`**
  - `classifyRow` with an `it.each` table, including Verse `0` (complete) and `verseEnd` only (incomplete).
  - `ensureTrailingBlank`, `patchRow`, `moveRow`, `deleteRow`: invariant holds, `error` cleared on edit, nothing removed automatically, delete of the trailing blank is a no-op. `moveRow` with an `it.each` table for the clamp: a drop below the trailing blank lands directly above it; a move from the trailing blank is a no-op; a mid-list move is unchanged.
  - `decideEndVerseFocus` `it.each`: next row blank → focus-book; next Book filled → blur; no next row → blur.
  - `getSaveQueue`, `toAddInput`, `countNonBlank`.
  - **fast-check property**: for any generated list and any sequence of patch/move/delete operations (keys drawn from the current list), the last row is always blank.
- **`runBulkSave.test.ts`** (fake `send` and fake timers)
  - Sends in queue order, one at a time (a new send never starts before the previous resolves).
  - `onRowSaved` called per success, `done` after the last.
  - Stops at the first `success: false`; later rows are never sent.
  - Rejection maps to "Could not save"; no ack in 10 s maps to "Timed out" and the late reply is ignored.
  - `isCancelled` stops the run.
  - **fast-check property**: for any queue length n and any failure index f (or none), the sent rows are exactly the first min(f + 1, n) rows in order.
- **`ScriptureReferenceInput.test.tsx`**: default layout unchanged; `inline` and `stacked` arrangements; `disabled`; handle's `focusBook` and `blur`; `onVerseEndChosen` fires on select and on clear, after the swap.
- **`BulkScriptureRow.test.tsx`**: trash and handle absent on the trailing blank row; trash position by layout; `data-state` values; error text and badge; focus tracking with `relatedTarget`.
- **`BulkScriptureDialog.test.tsx`**: stub `ScriptureReferenceInput` with a minimal fake that exposes buttons to set each field (react-select is exercised in its own tests and in Playwright). Mock `IonReorderGroup` to expose a trigger for `onIonItemReorder`. Cover: one blank row on open; a new blank row appears when a row is edited; delete; reorder; Save disabled and hint text for incomplete rows; Cancel with 0/1 filled rows closes, with 2 shows the confirmation (Keep editing returns, Discard closes), also via backdrop; Save success removes rows and closes; failure stops, keeps remaining rows and unlocks; locked state while saving; "Saving x of y" text; layout switch driven by a mocked `useResizeObserver` width. Import `../../test/ionicMocks` as `testing.md` requires.
- **`AddLowerThirdMenu.test.tsx` and `LowerThirdWidget.test.tsx`**: updated for four options; selecting Bulk Scripture opens the new dialog and not the single dialog.

### Playwright (`lower-third-bulk-scripture.spec.ts`)

Follows `lower-third-widget.spec.ts` for the Lower Thirds socket mock, with payload factories for the new add results (success, failure) per `testing.md`. Flows:

1. Open from the menu; enter three references with the keyboard flow (including the End Verse → next row's Book jump); the trailing blank row appears each time.
2. Reorder by dragging a handle; delete with the trash; verify the order of `add-to-library` commands the mock received after Save equals the on-screen order.
3. Cancel guard: one filled row closes; two filled rows show the confirmation.
4. Save with the third of four rows failing: the first two rows are gone, the third shows its message, the fourth is untouched, controls are unlocked.
5. Layout: at the `small-portrait` viewport the rows are stacked with icons on the left; at `large-landscape` the rows are one line with the trash on the right; at a width just above the 39rem threshold nothing overflows. This check is what confirms or adjusts `BULK_WIDE_MIN_WIDTH_REM`.
6. The Add menu at 1rem: "Title + Subtitle" is not truncated, and the four-option menu is not clipped at the narrowest widget.

jsdom cannot run the real reorder gesture, so unit tests drive `onIonItemReorder` directly. Flow 2 tries a real mouse drag in Playwright. If Ionic's gesture proves unreliable in that harness, the drag step falls back to the unit coverage plus a manual check on a tablet, and the spec's task list records that.

---

## Risks and Spikes

1. **Reorder inside a plain `Modal`.** The dashboard renders inside an `ion-content`, and `Modal` renders inline inside it, so the reorder group's closest `ion-content` is most likely the dashboard's, not the modal body (from Ionic's source as I remember it; the spike confirms). Auto-scroll during a drag would then scroll the wrong element, and a list taller than the modal body could not be dragged past the visible rows. Options if the spike shows this: (A) nest an `ion-content` in the modal body with an explicit height (`ion-content` has `contain: size`, so it collapses without one; the cost is a tall dialog even for one row and possible conflict with its keyboard scroll-assist and the `Modal`'s `visualViewport` handler); or (C) accept dragging within the visible rows only (about 8 in the wide layout on a tablet). Using `IonModal` instead was rejected because the project does not use it elsewhere. The spike is task 1 in `tasks.md`; drag on a real tablet. Do not silently drop reordering.
   **Status:** the tablet spike (tasks.md task 1) has not been done, because it needs a physical tablet. The dialog is built on option C (a plain `IonReorderGroup` in the shared `Modal`, no nested `ion-content`). A real mouse drag in desktop Chromium (Playwright flow 2) reorders correctly, but that does not show how touch auto-scroll behaves in a list taller than the modal body. The tablet check (tasks.md task 16) is still open and decides whether option A is needed.
2. **Threshold value.** 39rem was derived from the CSS minimums (it was 30rem until the numeric fields were widened from 5rem to 8rem, because two-digit values wrapped onto two lines at 5rem). The Playwright layout flow checks nine viewport widths (480 to 1280px): in every case the chosen layout fits its row with no overflow, and every field stays one line tall. It was not tested at finer steps around the exact switch point.
3. **Menu clipping at four options.** Playwright flow 6 checks, at 1280x800, that all four options are in the viewport, are on top at their centre point, and are not truncated, and that their font size equals the root size (1rem). It was not run on the smallest grid type.
4. **Dragging below the blank row.** Ionic's reorder group cannot restrict where a row may be dropped, so a row can be dragged over the trailing blank row while the gesture is active. `moveRow` clamps the drop to the position above it, and because the handler calls `complete()` with no argument, React's render decides the final order, so the row snaps to its clamped position when released.
5. **Duplicate on timeout.** Accepted (Req 10.11); documented in the runner.
6. **One broadcast per saved row.** Each `add-to-library` triggers a full `STC` library state broadcast, and each saved Scripture item triggers page measurement in the overlay when it is connected. Tens of rows are fine; if rows ever reach hundreds, a bulk command is the follow-up.
7. **`Modal` does not trap Escape reliably** (existing behavior): Escape reaches the guard only when the backdrop has focus. Not changed here.

## Documentation to update alongside the code

- `lower-thirds/requirements.md` Req 5.10 (done) and, when implemented, the `tasks.md` checklist.
- `.kiro/steering/architecture.md`: no change needed (no new boundary, event, or device).
- `code-style.md` / `testing.md`: no change. This feature follows the existing conventions, including the pure-module-plus-thin-component pattern in "Testability by Design".

---

## Requirement Traceability

| Requirement | Where it is addressed                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------- |
| 1           | `AddLowerThirdMenu` option and `AddMenuSelection`; `.lt-add-option` and `.lt-add-button` at `1rem` |
| 2           | `BulkScriptureDialog` (`Modal size="small"`, footer, autoFocus on first row, no persistence)       |
| 3           | `BulkScriptureRow` + `ScriptureReferenceInput` layouts + `useResizeObserver`/`remToPx` threshold   |
| 4           | `ensureTrailingBlank` called by `patchRow`, `moveRow`, `deleteRow`, `removeSavedRow`               |
| 5           | `IonReorderGroup`/`IonReorder`, `moveRow`, group `disabled` while saving                           |
| 6           | Trash button per row (not on trailing blank), `deleteRow`                                          |
| 7           | `decideEndVerseFocus`, `onVerseEndChosen`, `ScriptureReferenceInput` handle                        |
| 8           | `classifyRow`, row `data-state`, badge, footer hint, `canSave`                                     |
| 9           | `requestClose` + `ConfirmationModal`                                                               |
| 10          | `runBulkSave`, `handleSave`, locked state, progress text, spinner badge                            |
| 11          | No new permissions; no backend state; failure paths in Error Handling                              |
| 12          | CSS classes only, `TEST_ID_BULK_SCRIPTURE_*`, `data-state`, pure modules, test plan above          |
