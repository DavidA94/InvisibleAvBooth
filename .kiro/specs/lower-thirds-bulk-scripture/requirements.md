# Requirements Document — Lower Thirds: Bulk Scripture

## Introduction

This spec is an enhancement to the `lower-thirds` spec. It adds a **Bulk Scripture** entry to the Lower Thirds widget's Add menu. Bulk Scripture opens a dialog where a volunteer enters many scripture references in one sitting, puts them in the order they will be used, and saves them all into the Library at once.

The intended use is preparation before a service: the volunteer adds every reference the service will use, in order, so that during the service each one is a single **Show** tap in the Library.

The change is **frontend-only**. Saving reuses the existing `add-to-library` command, one reference per call. No backend, shared-type, or socket-event changes are required.

This spec also raises the text size of the Add button and its menu options (Req 1). That change applies to all four menu options, not only Bulk Scripture, and updates `lower-thirds` Req 5.10.

This spec depends on `lower-thirds` (Req 5 widget, Add menu, `add-to-library`) and on the existing `ScriptureReferenceInput`, `scriptureCascade`, `Modal`, and preset-reorder (`IonReorderGroup` / `IonReorder`) patterns.

---

## Glossary

- **Bulk Scripture Dialog**: The modal opened by the **Bulk Scripture** menu option. Contains a vertical list of Entry Rows.
- **Entry Row**: One scripture reference being composed in the dialog (Book, Chapter, Verse, End Verse).
- **Blank Row**: An Entry Row with no field set.
- **Complete Row**: An Entry Row with Book, Chapter, and Verse set. End Verse is optional. Verse `0` is a valid value (it selects a Psalm title) and counts as set.
- **Incomplete Row**: An Entry Row with at least one field set that is not a Complete Row.
- **Trailing Blank Row**: The last Entry Row in the list while it is blank. The dialog always ends with one (Req 4).
- **Wide Layout / Narrow Layout**: The two Entry Row layouts (Req 3), chosen by the available width of the dialog body.
- **Save Run**: One press of **Save**, during which Complete Rows are sent to the backend one at a time (Req 10).

---

## Requirements

### Requirement 1: Add Menu Entry and Text Size

**User Story:** As a volunteer, I want a Bulk Scripture option at the bottom of the Add menu and menu text I can read at arm's length, so that I can start bulk entry and pick any option without squinting.

#### Acceptance Criteria

1. THE Add menu SHALL list its options in this order: Title, Title + Subtitle, Scripture, **Bulk Scripture**. Bulk Scripture SHALL be the last (bottom) option.
2. SELECTING **Bulk Scripture** SHALL close the menu and open the Bulk Scripture Dialog. It SHALL NOT be a `LowerThirdType`; it is a menu action only and creates no item by itself.
3. THE text of every Add menu option and of the **Add** button label SHALL be `1rem`, replacing the current `0.8rem` on the options. `1rem` is the size already used for inputs and buttons across the project; this change SHALL NOT introduce a new font size.
4. EVERYTHING else in `lower-thirds` Req 5.10 (2.75rem minimum height, 0.25rem option gap, focus ring, Escape / outside-tap close, ARIA roles, Up/Down navigation) SHALL remain in force. The larger text SHALL NOT cause an option label to wrap or clip at the narrowest supported widget width; the longest label, "Title + Subtitle", SHALL fit on one line.

---

### Requirement 2: Bulk Scripture Dialog Structure

**User Story:** As a volunteer, I want the Bulk Scripture dialog to look and behave like the other Add dialogs but without options that do not apply, so that it feels familiar and uncluttered.

#### Acceptance Criteria

1. THE Bulk Scripture Dialog SHALL use the shared `Modal` component, with the header "Add Bulk Scripture", a scrollable body containing the Entry Rows, and a footer.
2. THE dialog SHALL NOT include the Auto-Dismiss toggle, the Auto-Dismiss duration input, or a **Go Live** button. Items saved from this dialog SHALL have no `autoDismissMs`.
3. THE footer SHALL contain **Cancel** and **Save**, matching the placement used by the existing Add dialog, and a status area (Req 8.6, Req 10.7) for the incomplete-row hint and the save progress text.
4. WHEN the dialog opens, THE dialog SHALL contain exactly one Entry Row (a Trailing Blank Row), and focus SHALL move to that row's Book field.
5. THE Entry Row list SHALL scroll within the dialog body when it is taller than the available height. The footer SHALL stay visible.
6. THE dialog SHALL NOT persist its rows. Closing the dialog, or reloading the page, discards unsaved rows.

---

### Requirement 3: Entry Row Layout

**User Story:** As a volunteer on a tablet or phone, I want each reference to fit the screen I have, so that I can see and edit several references without horizontal scrolling.

#### Acceptance Criteria

1. IN the **Wide Layout**, each Entry Row SHALL be a single line, left to right: a drag handle (Req 5), Book, Chapter, Verse, End Verse, and a trash button (Req 6). The four scripture fields SHALL share the line, with Book taking the most width.
2. IN the **Narrow Layout**, each Entry Row SHALL be a block. The drag handle and the trash button SHALL both be on the **left** side of the block, and Book, Chapter, Verse, and End Verse SHALL each be on their own line, stacked in that order.
3. THE trash button is on the **right** of the row in the Wide Layout and on the **left** in the Narrow Layout. These are the only differences between the two layouts besides the stacking of the four fields.
4. THE layout SHALL be chosen by measuring the dialog body's width with a `ResizeObserver` and comparing it against a threshold defined in rem and converted with `remToPx()` (steering §10). It SHALL NOT use viewport media queries, fixed pixel widths, or a hard-coded root font size. The layout SHALL update live when the width changes (for example, on rotation).
5. THE threshold SHALL be chosen so that, in the Wide Layout, Chapter, Verse, and End Verse remain usable (their numeric dropdowns show at least two digits) and Book shows enough of a name to be recognizable.
6. IN both layouts every interactive element (drag handle, trash button, each select) SHALL be at least 2.5rem tall and 2.5rem wide for icon buttons, and sizes SHALL be in rem. Row spacing SHALL use the `--space-control-gap` token.
7. THE Book, Chapter, Verse, and End Verse fields SHALL be the existing `ScriptureReferenceInput` selects with the same options, search behavior (digits-only, prefix match, numeric keypad), and cascade rules as in the single-Scripture dialog. `ScriptureReferenceInput` SHALL gain an opt-in inline layout mode for the Wide Layout. The single-Scripture Add and Edit dialogs SHALL render exactly as before.
8. EACH Entry Row SHALL be labeled by position for assistive technology (for example, "Reference 3") so the drag handle and trash button can be named "Reorder reference 3" and "Delete reference 3".

---

### Requirement 4: Always One Trailing Blank Row

**User Story:** As a volunteer, I want a fresh empty row to always be waiting at the bottom, so that I can keep adding references without hunting for an "add row" button.

#### Acceptance Criteria

1. THE dialog SHALL maintain this invariant after every change to the row list: IF the last Entry Row is not blank, THEN a new blank Entry Row SHALL be appended. The change includes editing a field, reordering, and deleting.
2. A new row SHALL be appended as soon as any field of the last row is set, for example as soon as a Book is chosen. It SHALL NOT wait for the row to become complete.
3. THE dialog SHALL NOT remove rows automatically. IF the volunteer clears a row, or a row in the middle is blank, it SHALL remain in place. A trailing blank row that the volunteer clears again after a new one was added SHALL also remain, so the list may then end in more than one blank row. Blank rows SHALL be ignored on save (Req 10.2).
4. APPENDING a row SHALL NOT steal focus or change the scroll position by itself. Focus changes only through Req 7.

---

### Requirement 5: Reordering

**User Story:** As a volunteer, I want to drag references into the order the service will use them, so that the Library order matches the order of the service.

#### Acceptance Criteria

1. EACH Entry Row except the Trailing Blank Row SHALL have a drag handle (the default `IonReorder` handle, matching the preset lists in the Camera and Sound Board admin forms) at the left edge of the row, in both layouts. The Trailing Blank Row SHALL NOT show a drag handle.
2. REORDERING SHALL use the same Ionic reorder primitives (`IonReorderGroup`, `IonReorder`) and the same `fromIdx` / `toIdx` splice approach as the preset lists, so touch drag behaves identically to the admin pages.
3. A ROW SHALL NOT be dropped below the Trailing Blank Row. The Trailing Blank Row has no drag handle and cannot be moved, so the last position in the list is reserved for it. IF a drag ends below it, THE row SHALL be placed immediately above the Trailing Blank Row, which is the last position any row can take.
4. THE order shown in the dialog at the moment **Save** is pressed SHALL be the order in which references are sent and therefore the order in which they appear at the end of the Library (Req 10).
5. REORDERING SHALL be disabled while a Save Run is in progress (Req 10.8).

---

### Requirement 6: Deleting Rows

**User Story:** As a volunteer, I want an obvious way to remove a reference I added by mistake, without learning a swipe gesture.

#### Acceptance Criteria

1. EACH Entry Row except the Trailing Blank Row SHALL show a trash button (Ionicons `trash-outline`) that is always visible, with no swipe required. The Trailing Blank Row SHALL NOT show a trash button.
2. THE trash button SHALL be on the right of the row in the Wide Layout and on the left in the Narrow Layout (Req 3.3).
3. TAPPING the trash button SHALL remove that row immediately, with no confirmation. Removing a single row is cheap to redo; a confirmation on each delete would slow down the main use case.
4. AFTER a delete the Req 4.1 invariant SHALL be re-evaluated.
5. THE dialog SHALL NOT use `SwipeableRow`.
6. DELETING SHALL be disabled while a Save Run is in progress (Req 10.8).

---

### Requirement 7: Focus and Keyboard Flow

**User Story:** As a volunteer typing many references on a tablet, I want focus to move forward on its own and the keyboard to stay out of the way when I am done, so that I can enter references quickly.

#### Acceptance Criteria

1. WITHIN a row the existing auto-advance (`nextFieldToFocus`, `lower-thirds` / scripture Req 19.11) SHALL apply unchanged: Book → Chapter → Verse → End Verse, moving only to the next field if it is empty.
2. WHEN the volunteer **selects a value** in End Verse, THE dialog SHALL decide as follows:
   1. IF the next Entry Row exists and its Book is empty, THEN focus SHALL move to that Book field (keyboard stays open), so the volunteer can start the next reference without tapping.
   2. OTHERWISE (the next row's Book is already filled, so focus would not auto-advance), THE End Verse field SHALL lose focus so the on-screen keyboard closes and the list has more room.
3. CLEARING End Verse, or choosing a value that is automatically swapped (Req 8.3), SHALL follow the same rule as a value selection.
4. THE dialog SHALL NOT intercept or customize the keyboard's Next, Enter, or Tab keys. Their behavior is whatever the browser and the on-screen keyboard do natively. The drag handle and trash button are not excluded from tab order.
5. FOCUS moves caused by this requirement SHALL be made synchronously inside the selection event handler (the same constraint as the existing auto-advance), because iPadOS only opens or keeps the keyboard for focus changes made within a user gesture.
6. THE row that receives focus SHALL be scrolled into view if it is not already visible.

---

### Requirement 8: Validation and Indicators

**User Story:** As a volunteer, I want to know which rows are wrong and why Save is unavailable, without error text cluttering a small screen.

#### Acceptance Criteria

1. THE dialog SHALL classify every Entry Row as Blank, Complete, or Incomplete (see Glossary). Classification SHALL use "is set" (not truthiness) so Verse `0` counts as set.
2. AN Incomplete Row SHALL show an error indicator: a `color-danger` border on the row and a small warning icon with an accessible name (for example, "Reference 3 is incomplete"). The indicator SHALL NOT include an inline message line, to keep rows compact.
3. THE existing cascade rules SHALL apply to each row exactly as in the single-Scripture dialog, including the automatic swap when End Verse is lower than Verse (`cascadeVerseChange`, `cascadeVerseEndChange`). A row SHALL therefore never hold an End Verse lower than its Verse, and this is never reported as an error.
4. THE error indicator of an Incomplete Row SHALL NOT be shown while focus is inside that row. This prevents a row from flashing red while the volunteer is still filling it in. It appears once focus leaves the row.
5. **Save** SHALL be disabled while any Entry Row is Incomplete (including the one with focus) and while there are no Complete Rows. Blank rows never block saving.
6. WHILE at least one Incomplete Row has an indicator showing (Req 8.4), THE footer status area SHALL show a short hint, for example "2 rows need attention". The hint is one line, using `color-danger` or `color-warning`. It SHALL give the reason Save is disabled; a disabled button with no explanation is not acceptable.
7. THE dialog SHALL NOT show per-row error text for incomplete rows. (Save-time backend errors are the one exception; see Req 10.6.)

---

### Requirement 9: Cancel Guard

**User Story:** As a volunteer who has entered a lot of references, I want a warning before I lose them, so that I do not tap Cancel when I meant Save.

#### Acceptance Criteria

1. WHEN the volunteer attempts to close the dialog through any path the shared `Modal` offers (the **Cancel** button, a backdrop tap, or the Escape key) AND **two or more** Entry Rows are not blank (Complete or Incomplete), THE dialog SHALL open a confirmation modal on top of it instead of closing. The web app has no device back-button hook, so none is covered.
2. THE confirmation SHALL reuse the existing `ConfirmationModal`. It SHALL state how many references will be discarded (for example, "Discard 5 references?") and offer **Keep editing** and **Discard** (destructive styling). **Keep editing** SHALL return to the dialog with all rows and focus state intact. **Discard** SHALL close both modals and drop the rows.
3. IF fewer than two Entry Rows are not blank, THE dialog SHALL close immediately without a confirmation.
4. THE guard SHALL count rows that remain after a failed Save Run (Req 10.6), so the volunteer is still protected from discarding the leftovers.
5. WHILE a Save Run is in progress, Cancel, backdrop tap, and Escape SHALL do nothing (Req 10.8). Closing mid-run is not offered.
6. THE confirmation modal SHALL itself close on Escape or backdrop tap as **Keep editing**, never as **Discard**.

---

### Requirement 10: Saving

**User Story:** As a volunteer, I want one Save to add every complete reference in the order I arranged them, and to see clearly how far it got if something goes wrong.

#### Acceptance Criteria

1. WHEN **Save** is pressed, THE dialog SHALL start a Save Run over the Complete Rows, in the order they are shown.
2. Blank Rows SHALL be ignored. (Incomplete Rows cannot exist at this point, Req 8.5.)
3. THE Save Run SHALL send one `add-to-library` command per Complete Row, each with `type: "Scripture"` and `content: { reference }` (with `verseEnd` only when set) and no `autoDismissMs`. It SHALL wait for each command's result before sending the next, so the backend appends items in dialog order.
4. THE new items SHALL appear at the **end** of the volunteer-added Library group, as the existing `addToLibrary` already does (`lower-thirds` Req 5.12). Duplicate references, within the dialog or against existing Library items, are allowed and SHALL NOT be detected or warned about.
5. WHEN a command succeeds, THE dialog SHALL remove that row from the list immediately. WHEN the last Complete Row succeeds, THE dialog SHALL close. Any remaining Blank Rows are discarded with it.
6. THE Save Run SHALL **stop at the first failure**. Rows that were not yet sent SHALL remain, untouched and in order, so that a later Save keeps the Library in the intended order. A command counts as a failure if the result is `success: false`, if the call rejects, or if no acknowledgement arrives within 10 seconds. The 10-second limit is required: the existing `sendCommand` waits on the socket acknowledgement with no timeout, so without it a lost connection would leave the dialog locked forever. A reply that arrives after the limit SHALL be ignored. The failed row SHALL show an error indicator and a short message under it (the backend's message when there is one, otherwise "Could not save"). This is the only place a per-row message is shown.
7. DURING a Save Run THE dialog SHALL show progress in two places: a spinner on the row currently being sent, and the footer status text "Saving 3 of 8…", where 8 is the number of Complete Rows when the run started and 3 is the one being sent. The status text SHALL be announced to assistive technology (`aria-live="polite"`).
8. DURING a Save Run THE dialog SHALL lock: **Save** and **Cancel** disabled; backdrop tap and Escape do nothing; all fields read-only; drag handles and trash buttons disabled.
9. WHEN a Save Run ends in failure, THE dialog SHALL **unlock everything** (not only the failed row): fields, reorder, delete, Save, and Cancel are all active again. The failed row's error remains until the volunteer edits that row or presses Save again.
10. PRESSING **Save** again after a failure SHALL start a new Save Run over the Complete Rows that remain, including the row that failed, with the progress count based on the remaining rows.
11. THE dialog SHALL NOT attempt to prevent a duplicate when a command's acknowledgement is lost after the backend applied it, or when a command that timed out is delivered later (Socket.io buffers emits while disconnected and sends them on reconnect). This risk is accepted: the Library is easy to correct, and idempotency would require backend changes.

---

### Requirement 11: Access, Permissions, and Lifecycle

**User Story:** As a volunteer, I want bulk entry available wherever I already add lower thirds, and I want it to be clear what happens when something goes wrong.

#### Acceptance Criteria

1. THE Bulk Scripture option SHALL be available to the same roles as the existing Add menu. No new permission is introduced.
2. THE dialog SHALL NOT require setup, configuration, or an admin step. It has no database or backend state of its own; the only state is the in-memory row list while the dialog is open (Req 2.6).
3. IF the socket is disconnected when **Save** is pressed, THE first command SHALL fail under Req 10.6, no rows are lost, and the volunteer can retry after reconnecting.
4. THE successful outcome SHALL be visible without extra confirmation: the dialog closes and the new items appear at the bottom of the Library.

---

### Requirement 12: Code and Test Conventions

#### Acceptance Criteria

1. ALL styling SHALL use CSS classes (no inline `style={{}}`), `rem` units, and theme tokens, per `code-style.md`. The existing `AddLowerThirdDialog` contains inline styles on its footer and duration input; this spec's new component SHALL NOT copy them.
2. EVERY new `data-testid` SHALL be a `TEST_ID_` constant in `constants/testIds.ts`, with no abbreviations in the value. Stateful elements SHALL expose `data-state` (for example, an Entry Row: `blank`, `complete`, `incomplete`, `saving`, `failed`) and the dialog SHALL expose `data-state` for its save status (`idle`, `saving`).
3. ROW-LIST LOGIC (classification, trailing-blank invariant, reorder, delete, next-row focus decision, Save Run sequencing and stop-at-first-failure) SHALL live in plain functions or a hook separate from the JSX, so it can be unit tested without rendering selects (`testing.md`, Testability by Design). Use `it.each` tables for the classification and focus-decision rules.
4. UNIT/COMPONENT tests (Vitest + RTL) SHALL cover each requirement above. PROPERTY tests (fast-check) SHALL cover: after any sequence of edit, reorder, and delete operations the last row is blank; and a Save Run over any list of Complete Rows sends them in list order and, with a failure injected at any index, sends exactly the rows up to and including that index.
5. A PLAYWRIGHT flow (`lower-thirds-bulk-scripture-flow.spec.ts`) SHALL cover: open from the menu, enter rows, reorder, delete, Cancel guard, Save success, and Save with a failure partway. It SHALL use payload factories and shared route handlers (`testing.md`).
6. THE tests that currently assert the Add menu's three options (`AddLowerThirdMenu.test.tsx`, `LowerThirdWidget.test.tsx`) SHALL be updated for the fourth option.

---

## Out of Scope

- Bulk entry of Title or Title + Subtitle items.
- Pasting a list of references as text and parsing it.
- Persisting drafts across closing the dialog or reloading.
- Duplicate detection, either within the dialog or against the Library.
- A bulk backend command, or atomic all-or-nothing saving. (Considered and rejected: one command per row keeps the change frontend-only, and stop-at-first-failure preserves order.)
- Reordering the Library after saving. The existing Library behavior is unchanged.
- Auto-removal of blank rows, and any cap on the number of rows.
- Custom handling of the keyboard's Next, Enter, or Tab keys (Req 7.4).

---

## Decisions and Risks

1. **Per-row sends, stop at first failure.** A bulk backend command would be atomic, but needs a new command type, shared types, and backend tests. Per-row sends need none. Stopping at the first failure was chosen over continuing because continuing could add rows 5–8 while leaving 4 behind, and a retry would then append 4 after 8, breaking the order the volunteer set up.
2. **Lost acknowledgement can create a duplicate** (Req 10.11). Accepted.
3. **Per-row state changes cause one `STC` state broadcast per saved row**, and each saved Scripture item is sent to the overlay for page measurement when the overlay is connected. For tens of rows this is acceptable. Revisit with a bulk command if rows regularly exceed that.
4. **Error indicator hidden while a row has focus** (Req 8.4) is an assumption made to avoid red flashes during normal entry. If it makes real failures hard to notice, show the indicator immediately and rely on the footer hint.
5. **No confirmation on single-row delete** (Req 6.3). Reconsider if accidental deletes occur in practice.
6. **Layout threshold** (Req 3.4–3.5) is chosen in the design after measuring the select widths on the smallest grid type (`small-portrait`, 3 columns).
