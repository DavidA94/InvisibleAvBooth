# Implementation Tasks — Session Manager

Tests are part of each task's definition of done (steering `testing.md`). A task is not complete until its tests pass. Unit and component tests use Vitest and RTL. Property tests use fast-check in the same file as the unit. Backend integration tests use `buildTestServer()` with the fake OBS. Frontend e2e uses Playwright with mocked HTTP and WebSocket. Coverage thresholds: 90% lines and statements, 85% branches per package.

All work is committed directly to `main`. `npm run ci` (output redirected to a file, read the tail) must pass before any commit. It runs lint, format check, build, `test:coverage` and `test:e2e`. Mark tasks complete in this file before committing. The commit message's last line is "Written by Kiro, Guided by David". Push after committing.

Comments follow the AGENTS.md rule: explain WHY (constraints, tradeoffs, what breaks if changed), not WHAT. New code follows `code-style.md`: no abbreviations in names (`acknowledge`, not `ack`), no inline styles, rem units.

---

## Phase 1: Shared Types, Constants & Registry

- [x] 1. Add `packages/shared/src/types/sessionManager.ts` — `SessionSummary`, `SessionManagerState`, `SessionManagerCommand` (`select | create | delete | delete-all`), `SessionManagerErrorCode` (including `INVALID_COMMAND`), `SessionManagerOutcome` (including `deleted-all` and `nothing-to-clear`), `SessionManagerResult`. Export from `index.ts`.
  - _Requirements: 11_

- [x] 2. Add `packages/shared/src/constants/sessionManager.ts` — `MAX_SESSIONS` (20, with the WHY comment from Req 1.5), `NEW_SESSION_DISPLAY_NAME`, and pure `getSessionDisplayName(speaker)` (trims; empty → "New Session"). Export. Unit tests including whitespace-only speaker.
  - _Requirements: 1.5, 2.2_

- [x] 3. Add `CTS_SESSION_MANAGER_COMMAND` and `STC_SESSION_MANAGER_STATE` to `socketEvents.ts`. Update `socketEvents.test.ts`.
  - _Requirements: 11_

- [x] 4. Add `session-manager` to `WIDGET_TYPE_REGISTRY` in `packages/shared/src/widgetTypeRegistry.ts` (displayName "Session Manager", min 2×3, no max, with the WHY comment). Update the doc comment above the registry (it lists only four of the five existing widgets). Create `widgetTypeRegistry.test.ts` (none exists) asserting every entry's shape and the new entry's values.
  - _Requirements: 9.1_

---

## Phase 2: Backend

- [x] 5. Add `packages/shared/src/liveActivity.ts` — `LiveActivity` and pure `computeLiveActivity({ obsStreaming, obsRecording, platformStatuses })` (D11). `livestream` = OBS streaming or any platform status other than `idle`/`error`; `recording` = OBS recording; `commandedState` is not an input. WHY comment: this is the single definition of live protection, and any feature that refuses actions while live must use it. Export from `index.ts`. Unit tests with `it.each` over every platform status, OBS streaming and recording combinations, and an empty platform list.
  - _Requirements: 14.1, 14.5_

- [x] 6. Adopt the shared rule in the existing guards (D11):
  - Backend: in `app.ts`, build `getLiveActivity()` from `obsService.getState()` and `platformService.getPlatformStates()` at call time. Pass it to `cameraService.setLiveActivityGuard` (replacing the inline rule) and to `SessionManifestService` as a constructor parameter; `clear()` uses it and the cached `BUS_OBS_STATE_CHANGED` flags and their subscription are removed. Keep the existing refusal messages and `CLEAR_BLOCKED_WHILE_LIVE` code (Req 14.6).
  - Frontend: `CameraWidget` (Reset PTZ `isLive`) and `SessionManifestModal` (Clear All `isLive`) call `computeLiveActivity` with the store's `obsState` and `platformStates` (status in `.state`), replacing their inline rules and the "keep the two definitions in step" comment.
  - Tests: update existing tests that relied on `commandedState` locking Reset PTZ; add that Clear All is refused (backend) and disabled (frontend) while a platform is `starting`, `stopping` or `no_source`; add that Reset PTZ is not refused by a leftover `commandedState` alone; existing Reset PTZ and Clear All tests otherwise pass unchanged.
  - _Requirements: 14.2–14.4, 14.6, 14.7_

- [x] 7. Add `BUS_SESSION_MANAGER_STATE_CHANGED = "bus:session-manager:state:changed"` to `eventBus/types.ts`. Create `gateway/modules/sessionManager/types.ts` with `SessionManagerEventMap`; intersect into root `EventMap`. `BUS_TEMPLATES_CHANGED` is reused, not redeclared.
  - _Requirements: 11.6_

- [x] 8. Add `SessionManifestService.replace(manifest)` — wholesale set (copy), `recompute()`, emit `BUS_SESSION_MANIFEST_UPDATED`. Comment why it is separate from `update()` (merge cannot delete keys) and `clear()` (preserves template ids). Unit tests: removes keys absent from the new manifest, recomputes `manifestReady`, emits once, does not alias the input object.
  - _Requirements: 3.2, 11.7_

- [x] 9. Changes to `LowerThirdService` (each with unit tests):
  - `replaceVolunteerItems(items)`: drops volunteer entries, appends **copies** (never aliased with the stored items, because `markUsed` and `reportPages` mutate library items in place), clears measurement timers of removed items, requests measurement for Scripture items with `pages === null` when the overlay is connected, emits state once. Template items untouched. After the call the library lists template items first, then volunteer items in saved order. `active` untouched.
  - `runBatched(callback)`: defers `emitState()` until the callback ends, emits once if anything asked, joins re-entrant calls, still emits if the callback throws.
  - A private `_templateProducesItem(template, manifest)` shared by `buildTemplateItem` and `countResolvableTemplates(manifest, templates)`; it trims speaker and title and refuses a Scripture template when the manifest has no scripture. Tests: count equals the number of template items in the library for the same manifest for every template type, including a Scripture template with no `{Scripture}` token, a whitespace-only speaker, and a template with an unresolved token. Update `recomputeTemplateItems` to use the shared predicate (this deliberately stops whitespace-only speakers and titles from producing template items, Req 2.5); add a regression test on `recomputeTemplateItems` for it.
  - **Fix the `requestMeasurement` timeout bug** (the shadowed `item` makes it test the first library item). The timeout callback returns early, without logging, when its item is no longer in the library. `recomputeTemplateItems` clears the timers of template items it drops. Tests: an unmeasured Scripture item still gets the single-page fallback when another library item already has pages; load A (unmeasured Scripture) → B → A before a result returns still ends with pages; a late result for a removed item is ignored; a load while the overlay is disconnected leaves Scripture items pending and measures them on connect; a timeout for a removed item logs nothing; template items unchanged by a load keep `used` and pages, changed ones start unused.
  - _Requirements: 2.5, 3.2, 4.6, 11.7_

- [x] 10. Implement `SessionManagerService` (`services/sessionManagerService.ts`) per the design. Constructor-injected: `manifestService`, `lowerThirdService`, `getLiveActivity` (the shared rule, Task 6), `templateDao`. Sessions array, selected id, initial empty session, `_liveBlock` (calls `getLiveActivity()`; livestream wins), `_hasData`, `_summarize`, `_pickNeighbor`, `_applySession` (guarded, apply-then-commit with rollback, wrapped in `runBatched`; if the rollback also throws, re-sync the selected session from the live services, Req 3.10), `select`, `create`, `delete`, `deleteAll` (collapses several empty sessions to one; `nothing-to-clear` only for one empty session), `reset()` for the test harness, snapshot handlers (skip the clone when the volunteer items are unchanged), template-change recount with a template cache refreshed at the start of `_emitState`, per-session count cache, de-duplicated state emission (only the broadcast path updates the last-emitted record; `getState()` does not), `destroy()`. Every bus handler and command handler catches, logs at ERROR and swallows or acknowledges a failure (Req 11.9). Logging per Req 12 (no names, ids length-capped, after validation). Comment the WHY of the `_applying` guard, the synchronous-bus assumption, apply-then-commit, and why Live comes from the shared rule pulled per command instead of a cache.
  - _Requirements: 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14.3_

- [x] 11. Unit tests for `SessionManagerService` (`it.each` for the rule matrix):
  - Initial state: one empty selected session.
  - Check order: not-found → already-selected → Live → limit/no-data, per command.
  - Live lock per command, using a fake `getLiveActivity`: livestream and recording each block, livestream wins in the code; delete of a non-selected session allowed while Live; auto-save continues while Live.
  - Delete selected: next neighbor, else previous, else a new empty session; delete of a non-selected session leaves the selection; delete of a missing session returns `SESSION_NOT_FOUND`.
  - Delete All: exactly one empty session → `nothing-to-clear`; several empty sessions → collapsed to one with no modal needed; with data → one empty session.
  - `_hasData` table (template ids and template-derived items do not count).
  - **Tripwire:** "no corruption during load" — loading A then B never writes A's manifest with B's items or vice versa, with a bus that emits synchronously.
  - **Failure safety:** a `replace` that throws leaves the previous session selected with its data restored and acknowledges a failure; a `replace` that throws twice keeps the previous selection, re-syncs it from the live services and acknowledges a failure; a throwing bus handler does not propagate into the emitter.
  - New session inherits nothing (template ids absent).
  - State emission is skipped when the summary is unchanged (lower-third phase events); template list read once per state build; counts update on `BUS_TEMPLATES_CHANGED` for non-selected sessions with no flash of stale counts.
  - Logging: `userId` present on user-triggered entries, no speaker or title in any entry, INFO for Blocked/limit/nothing-to-clear, WARN for not-found and invalid command, no log for auto-saves.
  - _Requirements: 1–8, 11, 12_

- [x] 12. Property-based tests (fast-check, same file): random sequences of `select | create | delete | delete-all` and of manifest/library events, with Live toggled at random. After every step: list non-empty, exactly one selected, selected in list, length ≤ `MAX_SESSIONS`, ids unique.
  - _Requirements: 11.8_

- [x] 13. Add `SessionManagerModule` (`register`, `registerSocket`, `emitInitialState`). Validate the payload fully before acting or logging (object, allowed `type`, string `sessionId` of bounded length); acknowledge `INVALID_COMMAND` otherwise; ignore a command without an acknowledgement function; catch handler exceptions and acknowledge a failure. Name the callback `acknowledge`. Wire `SessionManagerService` and the module in `app.ts` (construct after `manifestService`, `lowerThirdService` and the `getLiveActivity` closure from Task 6; add to the module list; destroy on teardown; return from `buildApp` for the harness). Module unit tests: valid commands, null/primitive/array payloads, wrong `type`, numeric or object or oversize `sessionId`, missing acknowledgement function, ack shape, broadcast on bus event, initial state, all roles accepted.
  - _Requirements: 9.6, 11_

- [x] 14. Backend integration tests (`tests/integration/gateway/session-manager.test.ts`):
  - Socket round trip for each command.
  - Edit the manifest and add a lower third, switch away and back: data restored. **Drift check:** after each mutation type (manifest update, add, edit, remove, activate/used flag), the stored session equals the working copy.
  - Switching force-clears an active lower third.
  - Template-derived lower thirds follow the loaded manifest and counts include them.
  - Live lock via the fake OBS (streaming and recording variants) and via fake platform states (`starting`, `stopping`, `no_source` lock; `idle`, `error` do not), including the delete-non-selected exception, and OBS already streaming when the server is built.
  - A second client receives state and the live manifest after a load; a reconnecting client receives current state.
  - Extend the harness: `resetServer` must call the service's `reset()` (the existing reset only calls `manifestService.clear()`, which keeps template ids, and never clears volunteer lower thirds), ordered so it does not write into the old session; `destroyServer` calls `destroy()`; add the service to the returned test context.
  - _Requirements: 3, 4, 8, 11, 13_

---

## Phase 3: Frontend

- [x] 15. `SwipeableRow` (D6). Move `SwipeableRow.tsx`, its test and its CSS from `components/lower-thirds/` to `components/` (update the Lower Thirds imports; move the `.swipeable-*` rules out of `LowerThirdWidget.css` into `SwipeableRow.css`). Move `transition` and `touch-action` into CSS and convert the action panel widths to rem (keep only the computed `transform` inline, with the code-style comment). Render `.swipeable-content` before the action panels in the DOM; reveal on focus entering an action panel; close on focus leaving the row and on Escape; honor `prefers-reduced-motion`; keep `onOpen`/`forceClose`. Add the click guard (swallow a child click only after a real swipe, clear the flag after pointer-up, never swallow `event.detail === 0`; a click while a panel is open closes it and is swallowed). Give the duplicate "Go Live" action panel on Lower Thirds template rows `aria-hidden` and `tabIndex={-1}`. Add the WHY comments. Tests: a swipe does not trigger a child button click, a 4 to 8 px tap does, keyboard Enter after a swipe does, a tap while a panel is open only closes it, focus reveals, blur closes, Escape closes, Tab order is content then actions. Run the whole Lower Thirds unit suite, plus Playwright `swipeable-row.spec.ts` and `lower-third-widget.spec.ts`, and fix any order-dependent assertions. If the reorder causes a visual or test problem that cannot be fixed simply, stop and report before falling back to an opt-in prop.
  - _Requirements: 3.1, 6.1, 10.5, 10.8, 10.13_

- [x] 16. Add `store/sessionManagerSlice.ts` (+ test), register it in `store/index.ts`, add `providers/socketModules/sessionManagerSocketModule.ts` (+ test) and register it in `SocketProvider.tsx`, add `hooks/useSessionManager.ts` (+ test: acknowledgement passthrough, `NOT_CONNECTED` with no socket, `TIMEOUT` after 5 seconds with fake timers, failure on disconnect while waiting, promise always settles). Define the frontend result type `SessionManagerCommandResult`. Add a header comment in the new slice and socket module saying how they differ from the existing `sessionManifest*` files.
  - _Requirements: 11.3, 11.4, 13.2, 13.5, 13.6_

- [x] 17. Add `components/session-manager/sessionManagerLogic.ts` — `SessionActionName`, `formatLowerThirdCount`, `getLiveReason(obsState, platformStates)` (wraps the shared `computeLiveActivity`), `getBlockedToastMessage`, `getLockStatusText`, `getResultToastMessage` (returns `{ message, severity }` or `null`; `null` for `already-selected`), `needsDeleteConfirmation`, `needsDeleteAllConfirmation`, `formatDeleteAllTitle`. Unit tests with `it.each` for every outcome, code and Live combination (livestream wins), checking the exact strings in the requirements (including `Loaded <name>`, "New session created", both `deleted` variants (`Session deleted. Loaded <name>.` and "Session deleted. New session created.") and "All sessions cleared"), including "That session no longer exists" (load), "Session already deleted" (delete), the limit toast with `maxSessions` from state, "Something went wrong. Try again.", the timeout wording for `create` and `delete-all`, and both status-line texts.
  - _Requirements: 2.4, 3.6, 3.9, 5.3, 5.4, 6.6–6.8, 6.11, 7.2–7.4, 8.3, 8.6, 13.5, 14.4_

- [x] 18. Add `SessionRow.tsx`: list item with `SwipeableRow`; row button with three lines (title line omitted when empty, truncating, full text in the accessible name); selected styling with check icon, `aria-current`, `data-state`; Delete action passed as `leftActions` with an icon and the word "Delete", `aria-label="Delete <Display Name>"`, and `aria-disabled` when delete is blocked. Non-selected rows keep their normal look while Live. Component tests: lines rendered/omitted, singular/plural, `aria-current`, accessible names, tap calls handler, a swipe does not call it, a tap while actions are open only closes them, blocked Delete still fires the handler, Tab order. The widget wires `onOpen`/`forceClose` so only one row is open at a time (`lower-thirds` Req 9.9).
  - _Requirements: 2, 3.1, 6.1, 6.2, 8.5, 10.1–10.3, 10.6, 10.8, 10.9_

- [x] 19. Add `SessionManagerWidget.tsx` and `SessionManagerWidget.css`; add test IDs to `constants/testIds.ts` (widget, list, row, delete button, new button, delete-all button, lock status, loading); register `"session-manager"` in `widgetRenderer.tsx` (+ test). Behavior:
  - Scrollable list; the selected row scrolls into view after load, create and delete.
  - Pinned Delete All (danger) and New (primary) at the bottom, side by side, ≥ 2.75rem, separated by the control gap.
  - The widget always sends commands. Live and limit state only drive the `aria-disabled` look (New, Delete All, the selected row's Delete), the status line (exact text from Req 8.6, linked with `aria-describedby`) and the toast wording; the backend's answer decides every outcome.
  - Delete confirmation only when `hasData`. Delete All confirmation (title `Delete all sessions (N)?`, confirm "Delete all") only when any session has data; otherwise the command is sent directly and the outcome decides between "Nothing to clear" and "All sessions cleared".
  - Pending state blocks a second command; 5-second timeout and disconnect end as failures; the generic and timeout toasts per Req 13.5.
  - Loading state until the first session state arrives; disconnected state via the existing overlay.
  - Focus: after deleting a session, focus the selected row; after Delete All, the Delete All button; the widget refocuses the opener after a modal closes (the shared `Modal` does not).
  - Toasts via `addNotification` with an `id` and the severity from `getResultToastMessage`; log only unexpected failures through the frontend logger (Req 12.4).
  - No inline styles; rem units only; `prefers-reduced-motion`.
  - Component tests cover each requirement bullet (Req 5–9, 13) with Ionic mocks imported per `testing.md`, including Live ending returning the buttons to normal without a reload (Req 8.9), the status text for livestream versus recording, a platform-driven lock, and that a stale "not live" store still sends the command.
  - _Requirements: 5, 6, 7, 8, 9, 10, 12.4, 13_

- [x] 20. Verify the notification layer announces toasts (polite live region, no focus move). If it does not, add the live region in `NotificationLayer` with a test. Record the result in a comment on the toast call site.
  - _Requirements: 10.10_

---

## Phase 4: End-to-End, Docs & Release

- [x] 21. Playwright (`playwright/e2e/session-manager-flow.spec.ts`) with payload factory `fixtures/payloads/sessionManager.ts` and shared routes `support/routes/sessionManager.ts`: create, load (toast and selection), delete with and without confirmation, delete all with confirmation, delete all over several empty rows (collapses), nothing to clear, Live lock (buttons greyed, toast on tap, status text, non-selected delete still works, platform `starting` locks), keyboard-only delete via Tab, 2-column layout keeps both buttons visible, and a mouse drag on a row does not load it. Run an axe scan if `@axe-core/playwright` is already a dependency. If not, ask before adding it. _(Done without an axe scan: `@axe-core/playwright` is not a dependency. Adding it is an open question for the owner.)_ Add a second-tablet case (two pages): the other page's list, selection, metadata and lower thirds update and it shows no toast (D10). Add a check that Reset PTZ, Clear All and the Session Manager buttons all lock and unlock together when a platform goes `starting` and then `idle` (Req 14).
  - _Requirements: all UI requirements_

- [x] 22. Documentation (source of truth must match code):
  - `architecture.md`:
    - §0 Frontend line: add the session-manager slice to the slice list (and the existing lower-third and mixer slices, which are missing).
    - §1 Scope: add Session Management. Fix the existing drift: the "Future Releases" text-overlay bullet is duplicated and lower thirds shipped.
    - §2 Backend as Authority: the live manifest and library stay authoritative; the Session Manager keeps snapshots of them per session and swaps them on load.
    - §2 Event Bus: list `SessionManagerService` as a subscriber of `BUS_SESSION_MANIFEST_UPDATED`, `BUS_LOWER_THIRD_STATE_CHANGED` and `BUS_TEMPLATES_CHANGED`.
    - §3 and §7: add the two socket events; add `SessionManagerService` to the §7 hot-reload table as a subscriber of `BUS_TEMPLATES_CHANGED` ("recounts per-session lower-third totals"); note there is no new hot-reload event.
    - §4: add a "Live protection" paragraph: one rule, `computeLiveActivity` in `packages/shared`, used by every feature that refuses actions while live (Reset PTZ, Clear All, Session Manager), on backend and frontend; new features must use it. Add one line that toasts are shown only on the tablet that acted, and there is no cross-device notification yet.
  - `docs/architecture-decisions/002-session-manager.md` (same format as 001: Status, Date, Context, Problem, Options Considered) capturing D1 (snapshot vs source of truth), D3 (synchronous guarded apply-then-commit load), D4 (`aria-disabled`), D6 (shared `SwipeableRow` fix and move), D7 (fresh sessions empty), D8 and D11 (one live rule, platforms in, `commandedState` out), D9 (persistence is a two-way door) and D10 (no cross-tablet notice, and why).
  - `lower-thirds` spec:
    - Risk 8 (swipe discovery) and design "Swipe-to-Reveal Implementation" and line ~101: note that `SwipeableRow` also reveals on keyboard focus, has a click guard, and lives in `components/`.
    - Risk 5 and Req 4.4 and 4.5 (library in memory, `used` flag "until backend restart"): note that volunteer items and their `used` flags are also saved per session and swapped on load.
    - Req 4.2 and 4.3: note that template resolvability trims the speaker and title (a whitespace-only value does not resolve).
    - Req 9.8: note that "volunteer-added items remain" applies to Clear All only, since loading a session swaps them.
    - Design invariant 7 (volunteer items stable): add "until a Session Manager load replaces them".
  - `livestream-control-system` spec:
    - Req 15.3 and 15.5, and the design section for Clear All: the live check is the shared rule (session-manager Req 14), which also counts platform states.
    - Req 15.1, 15.4 and 15.6, design ~214 and the lifetime table (~1277–1282): the manifest remains until the backend restarts, the operator clears it with Clear All, or a Session Manager load, New or delete replaces it. Note on Req 2.2 that `replace()` only receives previously validated snapshots.
    - Glossary: add that "session" there means the one working manifest, while the Session Manager keeps several saved sessions.
  - `video-control-and-preview` spec Req 5.17: the live check is the shared rule (session-manager Req 14). Remove `commandedState` from the listed conditions; the platform conditions are unchanged.
  - `dashboard-management`: Req 1.2, design ~144 and ~1300 widget lists: add `session-manager` (and the existing `soundboard`, which is pre-existing drift). Design ~688 `SwipeableRow` entry: widths are CSS rem and the component lives in `components/`.
  - `testing.md`: in "Test Harness", note that `resetServer` also resets `SessionManagerService`; rewrite the "Domain Files" sentence so it no longer lists only the initial-release domains, and add the session-manager payload and route files.
  - `docs/backend-manual-testing.md`: add the two socket events, and the same manifest-lifetime wording as above (~421).
  - `docs/setup.md`: add a section after "Configure the Sound Board" saying to add the widget through the grid editor and that sessions are in memory only (session-manager Req 1.1).
  - `FOLLOWUP.md`: add (1) a cross-device notification system, so other tablets can be told when a session loads or other shared state changes (session-manager D10); (2) `NotificationLayer` toast handling: a new toast closes the visible one, two toasts close together can present the first twice, and `Date.now()` ids can collide and drop a toast; (3) the `{Date}` token uses the UTC day, so an evening service in a US time zone can show tomorrow's date.
  - `.kiro/steering/git-interactions.md`: say `npm run ci` also runs `test:e2e`.
  - _Requirements: 9.2, 13.7, 14.2, documentation philosophy_

- [x] 23. Run `npm run ci` from the repo root (redirect to a file; read the tail). All of lint, format, build, `test:coverage` and `test:e2e` must pass, and `prettier --check` must pass on the spec files. Mark all tasks complete in this file, commit to `main` with the required last line, and push.
  - _Requirements: all_
