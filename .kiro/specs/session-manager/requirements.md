# Requirements Document — Session Manager

## Introduction

This spec adds a **Session Manager** dashboard widget. A _session_ is a saved pairing of the session metadata (speaker, title, scripture, template choices) and the volunteer-created lower thirds. The widget lets a volunteer prepare several sessions ahead of a multi-service day, load any of them with one tap, start fresh, and wipe everything between days.

This spec addresses three gaps:

1. There is no way to start a clean session while keeping what was prepared for another service. The metadata modal's **Clear All** only empties the single working manifest (it keeps the template selections and leaves lower thirds alone), and what it removes cannot be brought back.
2. There is no quick way to remove all lower thirds.
3. When running several services, there is no way to prepare unique details for each one ahead of time.

Sessions live **in server memory only**. A backend restart wipes them. This is an accepted risk because sessions are short-lived and the manifest and lower-third library they mirror are already in memory today.

This spec depends on `lower-thirds` (library, template items, overlay), `livestream-control-system` (session manifest, OBS state) and `multi-platform-streaming` (platform states, used for the Live lock). It also changes the live check of Reset PTZ from `video-control-and-preview`. It changes no existing REST or database contract. It adds two write methods, one read method and one batching helper to existing services (see design), fixes a measurement-timeout bug in `LowerThirdService` that session loading would otherwise expose (Req 4.6), adds one accessibility improvement to the shared `SwipeableRow` component, which moves out of the Lower Thirds folder (Req 10), and replaces the separate live checks of Reset PTZ and Clear All with one shared rule that the Session Manager also uses (Req 14).

---

## Glossary

- **Session**: A named set of data: one manifest (`SessionManifest`) plus a list of volunteer-created lower-third items. Identified by a server-generated id.
- **Selected Session**: The one session whose data is currently loaded into the live manifest and lower-third library. Exactly one session is selected at all times.
- **Working Copy**: The live manifest held by `SessionManifestService` and the live library held by `LowerThirdService`. Every edit in the existing widgets and modals changes the working copy. The Session Manager copies it into the Selected Session automatically.
- **Session Data**: A session "has data" when any of these is true: `speaker` is non-empty after trimming, `title` is non-empty after trimming, `scripture` is set, or it holds at least one volunteer-created lower third. Template selections (`titleTemplateId`, `descriptionTemplateId`) do **not** count. Template-derived lower thirds do not count on their own either, but they only exist when the manifest has a speaker, title or scripture, which already counts. So only lower thirds that are live (resolved and shown in the Lower Thirds widget) can ever add to the data of a session.
- **Live**: Defined once, by the shared rule in Req 14 (`computeLiveActivity`): OBS is streaming or recording, or any streaming platform is in a status other than `idle` or `error` (that is `starting`, `streaming`, `recovering`, `stopping` or `no_source`). The same rule locks Reset PTZ and the metadata modal's Clear All. Platforms count because stream start creates the platform broadcasts (a network round trip per platform that can take seconds) before OBS is asked to stream, so OBS alone reports not-live during that whole period. `stopping` and `no_source` count because a broadcast is still open in both, and each has a way out (Stop works on both), so they cannot leave the lock stuck.
- **Livestream Active**: OBS is streaming, or any platform is in a status other than `idle` or `error`. Takes precedence over recording in messages. A recording alone is **Recording Active**.
- **Display Name**: The session's speaker (trimmed), or "New Session" if the speaker is empty.
- **Blocked Action**: An action the widget refuses while Live. The refusal produces a toast and changes nothing.

---

## Requirements

### Requirement 1: Session Model and Lifecycle

**User Story:** As a volunteer stepping in last-minute, I want the system to always have a session ready, so that I never face an empty or broken state.

#### Acceptance Criteria

1. THE backend SHALL hold the list of sessions and the Selected Session id in memory. Nothing SHALL be written to SQLite or disk.
2. WHEN the backend starts, THE list SHALL contain exactly one session with an empty manifest (`{}`) and no lower thirds, and that session SHALL be selected.
3. THE list SHALL never be empty. THE Selected Session SHALL always be a member of the list.
4. A new session (created by New, Delete All, or deleting the last session) SHALL start with an empty manifest (`{}`) and no volunteer lower thirds. It SHALL NOT inherit template selections or any other value from an existing session. _(Consequence: a fresh session looks exactly like a freshly started backend. This spec does not change what the metadata modal pre-selects. The modal remembers the last template per device in `localStorage`, so two tablets may pre-select different templates after a new session. A session reset and a server restart therefore look the same in the modal, and that is accepted.)_ _(Operational consequence: a new session has no title template, so `manifestReady` is false and the OBS widget's stream button shows "Enter metadata" until the volunteer saves the metadata modal. This is the same as a freshly started backend.)_
5. THE number of sessions SHALL NOT exceed 20 (`MAX_SESSIONS`, defined once in `packages/shared`). _(Why 20: an arbitrary generous cap. A multi-service day needs well under ten. The cap exists to bound the list length and the per-event work in `SessionManagerService`, not memory.)_
6. Sessions SHALL be shared by all connected clients. A change made on one tablet SHALL appear on every other tablet without a reload.
7. Sessions SHALL appear in creation order. A new session is appended to the end of the list.

---

### Requirement 2: Session Row Content

**User Story:** As a volunteer, I want to identify each session at a glance, so that I load the right one under pressure.

#### Acceptance Criteria

1. EACH session row SHALL show up to three lines, in this order: (1) the Display Name, (2) the sermon title, (3) the lower-third count.
2. IF the speaker is empty after trimming, line 1 SHALL read "New Session".
3. IF the title is empty after trimming, line 2 SHALL NOT be rendered. The row SHALL NOT leave a blank gap.
4. Line 3 SHALL always render. It SHALL read "N lower thirds", or "1 lower third" when N is 1, and "0 lower thirds" when N is 0.
5. N SHALL equal the volunteer-created lower thirds plus the template-derived lower thirds that are resolvable for that session's manifest. For the Selected Session this equals the live library length, except that an on-air template item whose tokens stopped resolving stays in the library until dismissed (existing `recomputeTemplateItems` behavior) and is not counted. The count SHALL use the same test that decides whether a template item is built (including the trimmed speaker and title and the Scripture-needs-scripture rule), so the row and the library cannot disagree. The trimming applies to the live library too: a speaker or title that is only spaces SHALL NOT produce template lower thirds. (Today such a value produces a lower third showing blank text. This is a deliberate fix.)
6. Long text SHALL truncate with an ellipsis on one line per row. The full Display Name and title SHALL remain available to assistive technology.
7. The Selected Session row SHALL be visually distinct (Req 10.3) in every state, including while Live.
8. N SHALL update when the saved lower-third templates change, for sessions that are not selected as well as the selected one.
9. AFTER a load, New, or delete that selects a different session, THE widget SHALL scroll the Selected Session row into view, so a long list never hides the result.

---

### Requirement 3: Loading (Selecting) a Session

**User Story:** As a volunteer, I want to tap a session and have everything switch to it, so that I can move between services without re-typing.

#### Acceptance Criteria

1. TAPPING a session row (or activating it from the keyboard) SHALL load that session. A swipe or drag that starts on a row SHALL NOT load it, including a mouse drag, which fires a click on release. A tap that drifts a few pixels SHALL still load. Keyboard and assistive-technology activation SHALL always load. WHEN any row's swipe actions are revealed, a tap on any row SHALL only close the revealed actions and SHALL NOT load a session.
2. LOADING SHALL replace the live manifest with the session's manifest and replace the volunteer lower thirds in the live library with the session's volunteer lower thirds. Template-derived lower thirds SHALL be recomputed from the new manifest by the existing mechanism. After a load the library lists template-derived items first, then volunteer items in their saved order. (Live editing interleaves them by creation time. Storing positions was rejected as not worth the complexity.)
3. BEFORE replacing data, THE system SHALL force-clear any lower third currently showing, so nothing from the previous session stays on the overlay.
4. WHEN a session loads, every connected client SHALL receive the new manifest and library through the existing `stc:session:manifest:updated` and `stc:lower-third:state` events.
5. LOADING SHALL NOT show a confirmation or warning. (Nothing is lost because edits are saved automatically.)
6. WHEN the requesting client's load succeeds, THE widget SHALL show the toast `Loaded <Display Name>`.
7. TAPPING the already-selected session SHALL do nothing and SHALL NOT show a toast, whether or not the system is Live.
8. Loading SHALL be atomic from the point of view of the saving logic (Req 4.4): the half-loaded state SHALL never be written back into any session.
9. IF the target session no longer exists (deleted from another tablet), THE backend SHALL refuse with `SESSION_NOT_FOUND`. The widget SHALL show the toast "That session no longer exists". The list is already up to date because the backend broadcasts every change; the widget does not request state again.
10. Loading SHALL be failure-safe. THE backend SHALL commit the new selection only after all three steps (force-clear, manifest replace, library replace) succeed. IF any step throws, THE backend SHALL restore the previously selected session's data, keep it selected, log at ERROR, and acknowledge a failure (the generic failure path, Req 13.5). IF the restore also throws, THE backend SHALL keep the previous selection, log a second ERROR, copy whatever the live manifest and library now hold into the previously selected session (so the stored session matches what every client sees), and acknowledge a failure. A half-loaded state SHALL never be saved into any session other than the one that stays selected.

---

### Requirement 4: Automatic Saving

**User Story:** As a volunteer, I want my changes saved without thinking about it, so that I never lose work by forgetting a Save button.

#### Acceptance Criteria

1. THERE SHALL be no Save button.
2. WHENEVER the live manifest changes (any source), THE backend SHALL copy the new manifest into the Selected Session.
3. WHENEVER the live library changes, THE backend SHALL copy the volunteer-created items (`source === "volunteer"`) into the Selected Session. Template-derived items SHALL NOT be stored. They are derived from the manifest and the saved templates and are recomputed on load.
4. WHILE a load, delete-all, or delete-with-reselect is applying data to the live services, THE saving logic SHALL ignore the resulting change events.
5. Auto-saving SHALL continue while Live. The Live lock (Req 8) applies to the Session Manager widget's own actions, not to the metadata and lower-third widgets.
6. Saved volunteer items SHALL keep their `used` flag. Template-derived items follow the existing `recomputeTemplateItems` rules on load: an item whose content the load does not change keeps its id, `used` flag and page breakdown; an item whose content changes is rebuilt with a new id and starts unused. **Measurement SHALL NOT fail across a swap:** WHILE the overlay is connected, every Scripture lower third in the library after a load (volunteer or template-derived) SHALL end up with a page breakdown, either measured by the overlay or the single-page fallback after the measurement timeout, including when the volunteer switches away and back before a measurement returns. WHILE the overlay is not connected, Scripture items show as pending (the existing "Scripture · Pending" row label) and are measured when the overlay connects, the same as items added today. Stale measurement results, and timeouts, for items no longer in the library SHALL be ignored. The measurement-timeout bug in `LowerThirdService.requestMeasurement` (it tests the first library item instead of the one that timed out) SHALL be fixed as part of this spec.
7. THE row for the Selected Session SHALL update (name, title, count) within one network round trip of the change, without the volunteer doing anything.
8. THE metadata modal's **Clear All** keeps its behavior, apart from using the shared live rule (Req 14). Its result reaches the Selected Session through criterion 2 like any other manifest change, and it is blocked while Live by the shared rule (Req 14).

---

### Requirement 5: New Session

**User Story:** As a volunteer, I want to start a clean session with one tap, so that I can prepare the next service.

#### Acceptance Criteria

1. THE widget SHALL show a **New** button pinned to the bottom of the widget (same pinning pattern as the Lower Thirds Add button).
2. TAPPING New SHALL create an empty session (Req 1.4), append it, select it, and load it (Req 3.2, 3.3).
3. ON success, THE widget SHALL show the toast "New session created".
4. IF the list already holds `MAX_SESSIONS` sessions, THE New button SHALL appear disabled (Req 8.4 pattern) and tapping it SHALL show the toast "Session limit reached (20). Delete a session to add another." Nothing SHALL change.
5. WHILE Live, New SHALL be a Blocked Action (Req 8).

---

### Requirement 6: Delete a Single Session

**User Story:** As a volunteer, I want to remove a session I no longer need, so that the list stays short and clear.

#### Acceptance Criteria

1. SWIPING a session row SHALL reveal a **Delete** button, using the same swipe pattern as Lower Thirds rows (swipe left reveals the action on the right edge). Only one row's actions SHALL be revealed at a time, as for Lower Thirds rows (`lower-thirds` Req 9.9).
2. THE Delete button SHALL also be reachable without any gesture (Req 10.5).
3. IF the session has data (Glossary: Session Data), THE widget SHALL open a confirmation modal before deleting. The modal SHALL name the session ("Delete <Display Name>?"), state that its details and lower thirds will be removed, and offer "Cancel" and "Delete".
4. IF the session has no data, THE widget SHALL delete it immediately without a modal.
5. DELETING a session that is **not** selected SHALL remove it and change nothing else.
6. DELETING the Selected Session SHALL remove it and select and load a neighbor: the next session in the list, or the previous one if it was last. The widget SHALL show a single toast `Session deleted. Loaded <Display Name of neighbor>.`
7. DELETING the last remaining session SHALL automatically create a new empty session (Req 1.4), select it, and load it. The widget SHALL show a single toast "Session deleted. New session created."
8. DELETING a non-selected session SHALL show the toast "Session deleted".
9. WHILE Live, deleting a non-selected session SHALL be allowed. Deleting the Selected Session SHALL be a Blocked Action (Req 8). Only the confirmation for a session with data applies in addition.
10. IF the confirmation modal is open and the system becomes Live before the volunteer confirms, THE backend SHALL still refuse a delete of the Selected Session (Req 8.1), and the widget SHALL show the Req 8.3 toast.
11. IF the session to delete no longer exists (deleted from another tablet), THE backend SHALL refuse with `SESSION_NOT_FOUND` and THE widget SHALL show "Session already deleted", not the load wording, because the volunteer already got the result they wanted.

---

### Requirement 7: Delete All Sessions

**User Story:** As a volunteer at the end of the day, I want one button that wipes every session and starts clean, so that the next day does not begin with leftover details.

#### Acceptance Criteria

1. THE widget SHALL show a **Delete All** button pinned to the bottom of the widget, to the left of New. Delete All SHALL be red: a solid `--color-primary` fill with light text (4.7:1; the brighter `--color-danger` gives light text only ~3.1:1, below AA). New SHALL be a high-contrast outline button, not a second red one, because the theme's primary color is the same red and two red buttons side by side would defeat the separation. The two SHALL be separated by at least the standard control gap and each SHALL meet the touch-target minimum (Req 10.6).
2. IF at least one session has data, THEN TAPPING Delete All SHALL open a confirmation modal titled `Delete all sessions (<N>)?`, where N is the number of sessions, stating that **all** sessions and their lower thirds will be deleted and that this cannot be undone, with "Cancel" and "Delete all".
3. ON confirmation (or immediately when more than one session exists and none has data, criterion 4), THE backend SHALL delete every session, create one new empty session (Req 1.4), select it, load it, and force-clear any showing lower third. The widget SHALL show the toast "All sessions cleared".
4. IF exactly one session exists and it has no data, THEN TAPPING Delete All SHALL change nothing, SHALL NOT open a modal, and SHALL show the toast "Nothing to clear". The backend SHALL report this as a successful no-op (`outcome: "nothing-to-clear"`). IF more than one session exists and none has data, THEN TAPPING Delete All SHALL NOT open a modal and SHALL collapse the list to one empty session (criterion 3), so a list of empty rows can always be cleared with one tap. The widget SHALL always send the command and map the backend's outcome to the toast; it SHALL NOT decide "Nothing to clear" on its own.
5. Delete All SHALL NOT be a way to clear only the current session. To empty only the working manifest, the metadata modal's existing **Clear All** remains (its result is auto-saved into the Selected Session, Req 4.2). To remove one session, delete it (deleting the last session creates a fresh one).
6. WHILE Live, Delete All SHALL be a Blocked Action (Req 8), checked before the "Nothing to clear" test.
7. THE backend SHALL NOT require a confirmation flag. The confirmation is a UI step decided from the client's last state, and the backend does not re-check it. A stale client can therefore skip a confirmation (accepted, see Accepted Risks). The backend still re-evaluates the Live lock when the command arrives. Delete All is available to every role by design: volunteers are the intended users.

---

### Requirement 8: Live Lock

**User Story:** As a volunteer running a live service, I want the Session Manager to refuse changes that could swap my on-screen data mid-stream, so that I cannot ruin the broadcast by accident.

#### Acceptance Criteria

1. WHILE Live (Glossary, Req 14), THE backend SHALL refuse these commands with an error code and SHALL change nothing: load another session, New, Delete All, and delete of the Selected Session. The refusal SHALL be enforced in the backend regardless of what any client UI shows. The widget SHALL always send the command and let the backend decide; the client's own Live state only drives appearance and the status line, so a stale client store can never lock the volunteer out.
2. WHILE Live, THE backend SHALL allow delete of a session that is not selected, and SHALL allow auto-saving (Req 4.5).
3. A Blocked Action SHALL produce the toast `<Action> cannot be done while a livestream is in progress` if a livestream is active (`LIVESTREAM_ACTIVE`), otherwise `<Action> cannot be done while a recording is in progress` (`RECORDING_ACTIVE`). `<Action>` SHALL be, respectively: "Loading a session", "Creating a session", "Deleting all sessions", "Deleting the selected session". If both are active, the livestream wording SHALL be used.
4. WHILE Live, THE **New** and **Delete All** buttons SHALL appear greyed out. They SHALL use `aria-disabled="true"` and SHALL remain focusable and tappable so that a tap still produces the Req 8.3 toast. They SHALL NOT use the native `disabled` attribute, because a disabled button produces no event and therefore no explanation. The same appearance SHALL apply to New when the session limit is reached.
5. WHILE Live, the Delete button on the Selected Session row SHALL appear greyed out and use `aria-disabled="true"`. The Delete buttons on other rows SHALL appear normal. Session rows other than the selected one SHALL also keep their normal appearance while Live. _(Why: deleting a non-selected session is allowed while Live, and rows that look disabled would tell the volunteer they cannot be deleted. A tap that tries to load one gets the Req 8.3 toast, and the status line explains the rule.)_
6. THE widget SHALL show a visible status line while Live, with exactly this text: "Locked while live. Stop the stream to change sessions." when a livestream is active (including a stream that is starting), or "Locked while recording. Stop recording to change sessions." when only a recording is active. The second sentence tells the volunteer how to get out of the lock, for example after forgetting to stop a recording between services. It SHALL be text, not color alone, and SHALL be associated with the greyed-out buttons through `aria-describedby`.
7. BOTH the widget and the backend SHALL decide Live with the shared rule (Req 14). The widget passes the OBS and platform state from the frontend store. The backend reads `ObsService.getState()` and `StreamingPlatformService.getPlatformStates()` at the moment a command arrives, with no cached copy, so a backend restart during a stream or a removed platform can never leave a stale answer behind.
8. **Known gaps (accepted):** (a) A start with no platform configured goes straight to OBS, so only the OBS start call itself (a moment) is unprotected. (b) `ObsService` reports `streaming: false, recording: false` while OBS is disconnected. A livestream stays locked, because the relay drop moves the platforms to `no_source`. A recording-only service unlocks, because the recording stopped when OBS dropped, so there is nothing left to protect.
9. WHEN Live ends, THE buttons SHALL return to normal without a reload.

---

### Requirement 9: Widget Registration and Layout

**User Story:** As an admin, I want to add the Session Manager to a dashboard like any other widget, without disturbing existing dashboards.

#### Acceptance Criteria

1. THE widget type id SHALL be `session-manager`, display name "Session Manager", minimum size 2 columns × 3 rows, no maximum, registered in `WIDGET_TYPE_REGISTRY`.
2. THE widget SHALL be added to a dashboard by an admin through the existing grid editor. The editor already adds a widget to all four grid layouts (`dashboard-management` Req 5.7), so the 2×3 minimum SHALL fit the narrowest grid (3 columns). This spec SHALL NOT add it to any existing or default dashboard, and SHALL NOT migrate stored dashboards.
3. THE widget SHALL render a `WidgetContainer` as its outermost element with the title "Session Manager" and its own connection state.
4. THE session list SHALL scroll vertically inside the widget when it does not fit. The Delete All and New buttons SHALL stay pinned to the bottom and always be visible.
5. THE widget SHALL work at 2 columns wide. At that width the Delete All and New buttons SHALL sit side by side and each SHALL meet the touch-target minimum.
6. THE widget SHALL add no role rules of its own: every control works for every authenticated role (AvVolunteer, AvPowerUser, ADMIN). Who can see it is decided by the per-widget `roleMinimum` the admin sets in the grid editor (default AvVolunteer).
7. WHEN the socket is disconnected, THE widget SHALL show the existing connection/unavailable treatment (`WidgetErrorOverlay`) and SHALL NOT allow commands. WHEN the socket is connected but the first session state has not arrived yet, THE widget SHALL show a loading state and SHALL NOT allow commands.

---

### Requirement 10: Accessibility (WCAG 2.1 AA)

**User Story:** As any volunteer, including one using a keyboard, a screen reader, or a bright or dim room, I want every control to be operable and readable.

#### Acceptance Criteria

1. THE session list SHALL use list semantics (`<ul>`/`<li>`). Each row's tappable body SHALL be a real `<button>` so it is focusable and activates with Enter and Space. (1.3.1, 2.1.1, 4.1.2)
2. EACH row button's accessible name SHALL include the Display Name, title (when present), lower-third count, and "selected" when selected.
3. THE Selected Session SHALL be indicated by more than color: a check icon, a heavier border, and `aria-current="true"` on its row button. (1.4.1, 4.1.2)
4. Text and meaningful graphics SHALL meet the contrast ratios in `architecture.md` §9 (4.5:1 text, 3:1 non-text). `color-text` on `color-surface` is already ~11.6:1. Greyed-out `aria-disabled` buttons are exempt as inactive controls but SHALL remain legible and keep a visible boundary of at least 3:1. (1.4.3, 1.4.11)
5. THE swipe gesture SHALL have a non-gesture equivalent. `SwipeableRow` SHALL reveal its actions when focus moves into the action panel, and SHALL close them when focus leaves or Escape is pressed. A keyboard or screen-reader user SHALL reach Delete by Tab from the row button. (2.1.1, 2.5.1) This change is made once in the shared `SwipeableRow`, so Lower Thirds rows gain it too.
6. EVERY interactive element SHALL be at least 2.75rem × 2.75rem for primary actions and 2.5rem × 2.5rem for secondary, per `architecture.md` §10. Delete All and New SHALL be primary (≥ 2.75rem). The revealed Delete button SHALL show an icon with the word "Delete" below it (the Lower Thirds swipe-action pattern), be at least 2.5rem wide, and fill the full row height. (2.5.5, 2.5.8)
7. A visible focus indicator SHALL appear on every focusable element in the widget, with at least 3:1 contrast against its neighbors. (2.4.7)
8. Tab order SHALL follow reading order: row button, then that row's Delete button, then the next row, then Delete All, then New. (2.4.3)
9. Delete SHALL have an accessible name that includes the session: "Delete <Display Name>". (2.4.6, 4.1.2)
10. Toast messages SHALL be announced to assistive technology without moving focus (a polite live region). (4.1.3) The implementation SHALL verify that the existing notification layer provides this, and add it if it does not.
11. AFTER deleting a session, FOCUS SHALL move to the Selected Session row button (or to New if the list is not focusable), so focus is never lost to the document body. AFTER Delete All, focus SHALL return to the Delete All button. (2.4.3)
12. Both confirmation modals SHALL use the existing `ConfirmationModal`. The destructive button SHALL be labeled with its action ("Delete", "Delete all"), not "OK". (3.3.4) **Known gap (accepted):** the shared `Modal` has no focus trap, no initial focus, no focus return, no `aria-modal`, and Escape does not reach it from inside the dialog. This spec does not fix it. It affects every modal in the app and is left for a separate accessibility pass.
13. Animations (row reveal) SHALL be at most 200 ms and SHALL respect `prefers-reduced-motion`. (2.3.3)
14. NO information SHALL depend on position or color alone. The Live lock status is text. (1.4.1, 1.3.3)

---

### Requirement 11: Backend Authority and Contract

**User Story:** As a system maintainer, I want one place that owns session rules, so that every client behaves the same way.

#### Acceptance Criteria

1. THE backend SHALL expose a `SessionManagerService` as the single owner of the session list, the selection, the Live lock, and the rules in this document.
2. NO widget or client SHALL write session data directly. Clients send commands (`select`, `create`, `delete`, `delete-all`) and receive state.
3. THE backend SHALL broadcast a **summary** of the sessions to all clients: for each session `id`, `speaker`, `title`, `lowerThirdCount`, `hasData`; plus `selectedId` and `maxSessions`. It SHALL NOT send full manifests or library items for non-selected sessions.
4. WHEN a client connects or reconnects, THE backend SHALL send the current summary state (the existing `cts:request:initial:state` flow).
5. EACH command SHALL be acknowledged with a result that is either success (with an `outcome`) or failure (with a `code`). Codes: `LIVESTREAM_ACTIVE`, `RECORDING_ACTIVE`, `SESSION_LIMIT_REACHED`, `SESSION_NOT_FOUND`, `INVALID_COMMAND` (malformed command) and `INTERNAL_ERROR` (the command threw, including a load that was rolled back, Req 3.10). The last two are handled by the generic failure path (Req 13.5). A command sent without an acknowledgement function SHALL be ignored.
6. THE service SHALL follow the event-bus rule: it subscribes to manifest, lower-third and template events itself. No existing service SHALL be modified to call it.
7. THE service SHALL reach the live manifest and library only through two new, narrowly scoped write methods (`SessionManifestService.replace`, `LowerThirdService.replaceVolunteerItems`), one new batching helper (`LowerThirdService.runBatched`) and the existing `forceClear`. It SHALL also use one new read method (`LowerThirdService.countResolvableTemplates`), and it SHALL decide Live only through the shared rule (Req 14).
8. THE system SHALL keep these invariants after every command: list non-empty; exactly one selected; selected id is in the list; list length ≤ `MAX_SESSIONS`; session ids unique.
9. EVERY command handler and EVERY bus handler in the Session Manager SHALL catch its own exceptions. A bus handler that throws SHALL be logged at ERROR and SHALL NOT propagate into the emitting service (the event bus is a synchronous `EventEmitter`, so an uncaught exception would break Lower Thirds or the manifest on air). A command handler that throws SHALL still acknowledge a failure.
10. THE socket module SHALL validate every incoming command fully before acting or logging: the payload is an object, `type` is one of the four allowed values, and `sessionId` (when required) is a string of bounded length. Anything else is acknowledged as `INVALID_COMMAND`.

---

### Requirement 12: Logging

**User Story:** As a maintainer, I want to know what happened after a failure.

#### Acceptance Criteria

1. THE backend SHALL log at INFO each of: session selected, created, deleted, deleted-all (with how many sessions were removed). Each entry SHALL include the `userId` and a context object with the session id(s). Speaker names and titles SHALL NOT be logged.
2. A Blocked Action, `SESSION_LIMIT_REACHED` and a `nothing-to-clear` outcome SHALL be logged at INFO with their code or outcome. `SESSION_NOT_FOUND` and `INVALID_COMMAND` SHALL be logged at WARN. A caught handler exception SHALL be logged at ERROR with the command type. Log entries SHALL be written after validation, with the session id length-capped.
3. Auto-saves SHALL NOT be logged (routine, high-frequency).
4. THE frontend SHALL log through the existing frontend logger only for unexpected failures: `NOT_CONNECTED`, `TIMEOUT`, `INVALID_COMMAND`, an unknown code, or a failure the widget did not expect. It SHALL NOT log Blocked Actions, `SESSION_LIMIT_REACHED`, `SESSION_NOT_FOUND` or `nothing-to-clear`, which are expected outcomes.

---

### Requirement 13: Failure Handling and Lifecycle

**User Story:** As a volunteer, I want predictable behavior when something goes wrong.

#### Acceptance Criteria

1. **Backend restart:** All sessions are lost and one empty session exists (Req 1.2). The live manifest and library are also empty after a restart, so the two stay consistent. No recovery is attempted and no notice is shown. This is a two-way door: sessions can be persisted later (a table keyed by session id holding the manifest and items) without changing the socket contract, because clients only see summaries.
2. **Client reconnect:** On reconnect the widget SHALL replace its list with the server state (Req 11.4). No stale selection is kept.
3. **Two tablets, one session:** Edits from either tablet save to the same Selected Session (the working copy is shared). No per-client selection exists.
4. **Template admin changes:** WHEN an admin edits saved lower-third templates, the counts on all rows SHALL update (Req 2.8).
5. **Unexpected failure:** IF a command fails for any reason not listed in Req 11.5, or with `INVALID_COMMAND`, `INTERNAL_ERROR`, `NOT_CONNECTED` (no socket) or `TIMEOUT`, THE widget SHALL show the toast "Something went wrong. Try again." It SHALL NOT leave a button stuck in a pending state. For a `TIMEOUT` of a `create` or `delete-all` command the toast SHALL instead read "No response. Check the session list before trying again.", because the command may have succeeded and a retry could duplicate it.
6. **Pending state:** WHILE a command is awaiting acknowledgement, THE widget SHALL prevent a second command from being sent from the same widget and SHALL show the pressed control as pending. THE widget SHALL give up waiting after 5 seconds (the same timeout as the metadata modal) and when the socket disconnects, treating both as a failed command (criterion 5).
7. THE first-time setup is: an admin adds the Session Manager widget to a dashboard. There is no other setup, no stored credentials, and no migration.

---

### Requirement 14: Shared Livestream and Recording Protection

**User Story:** As a volunteer, I want every control that must not change things on air to lock and unlock at the same moments, so that the system behaves the same way everywhere and I never have to guess which rule applies.

#### Acceptance Criteria

1. THE system SHALL define live protection once, as a pure function in `packages/shared`: `computeLiveActivity({ obsStreaming, obsRecording, platformStatuses })` returning `{ livestream: boolean; recording: boolean }`. `livestream` is true when OBS is streaming or any platform status is neither `idle` nor `error`. `recording` is true when OBS is recording.
2. EVERY feature that refuses an action while live SHALL use this function and no other rule. In this release that is: Reset PTZ (`video-control-and-preview` Req 5.17), the metadata modal's Clear All (`livestream-control-system` Req 15.3 and 15.5), and the Session Manager (Req 8). A future feature that needs protection SHALL use the same function.
3. THE backend SHALL build one function in `app.ts` that calls `computeLiveActivity` with `ObsService.getState()` and `StreamingPlatformService.getPlatformStates()` at call time, and SHALL inject it into `CameraService` (the existing `setLiveActivityGuard`), `SessionManifestService` and `SessionManagerService`. No service SHALL keep its own cached live flags.
4. THE frontend SHALL call the same function with the OBS and platform state in the store, in `CameraWidget` (Reset PTZ), `SessionManifestModal` (Clear All) and `SessionManagerWidget`. The frontend result only drives appearance; the backend decides.
5. OBS `commandedState` SHALL NOT be part of the rule. It is set only after OBS confirms a start, so it gives no earlier signal, and nothing clears it when the stream or recording is stopped inside OBS or the app's Stop call fails, so it can leave a lock on with nothing live. A livestream that loses OBS stays locked through the platform states (Req 8.8).
6. THE existing refusal messages and codes of Reset PTZ ("Unavailable while recording or streaming", "Cannot reset PTZ while recording or streaming") and Clear All (`CLEAR_BLOCKED_WHILE_LIVE`) SHALL stay as they are. Only the rule behind them changes.
7. **Behavior changes this causes (deliberate):** Clear All is also refused while a platform is `starting`, `streaming`, `recovering`, `stopping` or `no_source`, not only while OBS reports streaming or recording. Reset PTZ is no longer refused because of a leftover `commandedState` alone (for example after a stream was stopped inside OBS).

---

## Accepted Risks and Deferred Decisions

Each item below was reviewed and deliberately left out of this release. Revisit them if live use shows a problem.

- **Server restart loses sessions** (Req 13.1). Two-way door; persistence can be added later.
- **Other tablets get no notice when a session loads** (D10). Only the tablet that sent the command shows a toast. Other tablets see the list, metadata and lower thirds update, without a message. A cross-device notification system is a possible future follow-up for the whole app (recorded in `FOLLOWUP.md`).
- **Nothing shows which session the metadata modal or Lower Thirds widget is editing.** The modal also re-fills its draft whenever the manifest changes (existing behavior), so a load from another tablet replaces an open draft. Deferred.
- **Bulk Scripture and open edit dialogs on other tablets** write to whichever session is selected when they submit. Same cause as the missing session indicator above.
- **Rows can look identical.** Two untouched sessions both read "New Session" with "0 lower thirds". A numbering or label feature is a small future add.
- **Delete is behind a swipe with no visible hint.** Same accepted pattern as Lower Thirds (`lower-thirds` Risk 8).
- **Live lock gaps** (Req 8.8): a start with no platform configured, and a recording-only service while OBS is disconnected.
- **Stale platform entry in the frontend store.** The frontend platform store only adds and updates entries. A platform removed by an admin while it was live can leave the widget looking locked until a reload. The backend still decides, so a command that the backend allows succeeds.
- **Stale confirmation.** The client decides whether a delete needs a confirmation from its last state, and the backend does not re-check. A tablet with stale state can delete a session that just gained data without a prompt. The window is narrow and accepted.
- **Template-derived items whose content changes on load start unused** (Req 4.6). Sessions cannot be switched while a stream is live, so "used" only matters within one stream.
- **After a load, template items come before volunteer items** (Req 3.2).
- **Delete All is open to every role** (Req 7.7), by design.
- **Template selections are not session data** (Glossary). A session holding only template selections is deleted without a prompt.
- **Shared `Modal` accessibility gaps** (Req 10.12).
- **Stream or recording across services** is not supported. The system assumes the stream stops between services, so the Live lock never blocks a normal day.
