# Implementation Tasks — Session Manager

Tests are part of each task's definition of done (steering `testing.md`). A task is not complete until its tests pass. Unit and component tests use Vitest and RTL. Property tests use fast-check in the same file as the unit. Backend integration tests use `buildTestServer()` with the fake OBS. Frontend e2e uses Playwright with mocked HTTP and WebSocket. Coverage thresholds: 90% lines and statements, 85% branches per package.

All work is committed directly to `main`. `npm run ci` (output redirected to a file, read the tail) must pass before any commit. It runs lint, format check, build, `test:coverage` and `test:e2e`. Mark tasks complete in this file before committing. The commit message's last line is "Written by Kiro, Guided by David". Push after committing.

Comments follow the AGENTS.md rule: explain WHY (constraints, tradeoffs, what breaks if changed), not WHAT. New code follows `code-style.md`: no abbreviations in names (`acknowledge`, not `ack`), no inline styles, rem units.

---

## Phase 1: Shared Types, Constants & Registry

- [ ] 1. Add `packages/shared/src/types/sessionManager.ts` — `SessionSummary`, `SessionManagerState`, `SessionManagerCommand` (`select | create | delete | delete-all`), `SessionManagerErrorCode` (including `INVALID_COMMAND`), `SessionManagerOutcome` (including `deleted-all` and `nothing-to-clear`), `SessionManagerResult`. Export from `index.ts`.
  - _Requirements: 11_

- [ ] 2. Add `packages/shared/src/constants/sessionManager.ts` — `MAX_SESSIONS` (20, with the WHY comment from Req 1.5), `NEW_SESSION_DISPLAY_NAME`, and pure `getSessionDisplayName(speaker)` (trims; empty → "New Session"). Export. Unit tests including whitespace-only speaker.
  - _Requirements: 1.5, 2.2_

- [ ] 3. Add `CTS_SESSION_MANAGER_COMMAND` and `STC_SESSION_MANAGER_STATE` to `socketEvents.ts`. Update `socketEvents.test.ts`.
  - _Requirements: 11_

- [ ] 4. Add `session-manager` to `WIDGET_TYPE_REGISTRY` in `packages/shared/src/widgetTypeRegistry.ts` (displayName "Session Manager", min 2×3, no max, with the WHY comment). Update the doc comment above the registry (it lists only four of the five existing widgets). Create `widgetTypeRegistry.test.ts` (none exists) asserting every entry's shape and the new entry's values.
  - _Requirements: 9.1_

---

## Phase 2: Backend

- [ ] 5. Add `BUS_SESSION_MANAGER_STATE_CHANGED = "bus:session-manager:state:changed"` to `eventBus/types.ts`. Create `gateway/modules/sessionManager/types.ts` with `SessionManagerEventMap`; intersect into root `EventMap`. `BUS_TEMPLATES_CHANGED` and `BUS_PLATFORM_STATE_CHANGED` are reused, not redeclared.
  - _Requirements: 11.6_

- [ ] 6. Add `SessionManifestService.replace(manifest)` — wholesale set (copy), `recompute()`, emit `BUS_SESSION_MANIFEST_UPDATED`. Comment why it is separate from `update()` (merge cannot delete keys) and `clear()` (preserves template ids). Unit tests: removes keys absent from the new manifest, recomputes `manifestReady`, emits once, does not alias the input object.
  - _Requirements: 3.2, 11.7_

- [ ] 7. Changes to `LowerThirdService` (each with unit tests):
  - `replaceVolunteerItems(items)`: drops volunteer entries, appends **copies** (never aliased with the stored items, because `markUsed` and `reportPages` mutate library items in place), clears measurement timers of removed items, requests measurement for Scripture items with `pages === null` when the overlay is connected, emits state once. Template items untouched. After the call the library lists template items first, then volunteer items in saved order. `active` untouched.
  - `runBatched(callback)`: defers `emitState()` until the callback ends, emits once if anything asked, joins re-entrant calls, still emits if the callback throws.
  - A private `_templateProducesItem(template, manifest)` shared by `buildTemplateItem` and `countResolvableTemplates(manifest, templates)`; it trims speaker and title and refuses a Scripture template when the manifest has no scripture. Tests: count equals the number of template items in the library for the same manifest for every template type, including a Scripture template with no `{Scripture}` token, a whitespace-only speaker, and a template with an unresolved token. Update `recomputeTemplateItems` to use the shared predicate.
  - **Fix the `requestMeasurement` timeout bug** (the shadowed `item` makes it test the first library item). Tests: an unmeasured Scripture item still gets the single-page fallback when another library item already has pages; load A (unmeasured Scripture) → B → A before a result returns still ends with pages; a late result for a removed item is ignored; a load while the overlay is disconnected measures on connect.
  - _Requirements: 2.5, 3.2, 4.6, 11.7_

- [ ] 8. Implement `SessionManagerService` (`services/sessionManagerService.ts`) per the design. Constructor-injected: `manifestService`, `lowerThirdService`, `platformService`, `templateDao`. Sessions array, selected id, initial empty session, `_liveBlock` (OBS booleans from `BUS_OBS_STATE_CHANGED` plus `platformService.getPlatformStates()` read at call time: `starting`/`streaming`/`recovering` are Live), `_hasData`, `_summarize`, `_pickNeighbor`, `_applySession` (guarded, apply-then-commit with rollback, wrapped in `runBatched`), `select`, `create`, `delete`, `deleteAll` (collapses several empty sessions to one; `nothing-to-clear` only for one empty session), `reset()` for the test harness, snapshot handlers (skip the clone when the volunteer items are unchanged), template-change recount with a template cache refreshed at the start of `_emitState`, per-session count cache, de-duplicated state emission (only the broadcast path updates the last-emitted record; `getState()` does not), `destroy()`. Every bus handler and command handler catches, logs at ERROR and swallows or acknowledges a failure (Req 11.9). Logging per Req 12 (no names, ids length-capped, after validation). Comment the WHY of the `_applying` guard, the synchronous-bus assumption, apply-then-commit, and why Live is pulled from the platform service instead of cached.
  - _Requirements: 1, 2, 3, 4, 5, 6, 7, 8, 11, 12_

- [ ] 9. Unit tests for `SessionManagerService` (`it.each` for the rule matrix):
  - Initial state: one empty selected session.
  - Check order: not-found → already-selected → Live → limit/no-data, per command.
  - Live lock per command; streaming wins over recording; platform `starting`, `streaming` and `recovering` block; `idle`, `stopping`, `error` and `no_source` do not; a platform removed while `starting` does not leave the lock on; delete of a non-selected session allowed while Live; auto-save continues while Live.
  - Delete selected: next neighbor, else previous, else a new empty session; delete of a non-selected session leaves the selection; delete of a missing session returns `SESSION_NOT_FOUND`.
  - Delete All: exactly one empty session → `nothing-to-clear`; several empty sessions → collapsed to one with no modal needed; with data → one empty session.
  - `_hasData` table (template ids and template-derived items do not count).
  - **Tripwire:** "no corruption during load" — loading A then B never writes A's manifest with B's items or vice versa, with a bus that emits synchronously.
  - **Failure safety:** a `replace` that throws leaves the previous session selected with its data restored and acknowledges a failure; a throwing bus handler does not propagate into the emitter.
  - New session inherits nothing (template ids absent).
  - State emission is skipped when the summary is unchanged (lower-third phase events); template list read once per state build; counts update on `BUS_TEMPLATES_CHANGED` for non-selected sessions with no flash of stale counts.
  - Logging: `userId` present on user-triggered entries, no speaker or title in any entry, INFO for Blocked/limit/nothing-to-clear, WARN for not-found and invalid command, no log for auto-saves.
  - _Requirements: 1–8, 11, 12_

- [ ] 10. Property-based tests (fast-check, same file): random sequences of `select | create | delete | delete-all` and of manifest/library events, with Live toggled at random. After every step: list non-empty, exactly one selected, selected in list, length ≤ `MAX_SESSIONS`, ids unique.
  - _Requirements: 11.8_

- [ ] 11. Add `SessionManagerModule` (`register`, `registerSocket`, `emitInitialState`). Validate the payload fully before acting or logging (object, allowed `type`, string `sessionId` of bounded length); acknowledge `INVALID_COMMAND` otherwise; ignore a command without an acknowledgement function; catch handler exceptions and acknowledge a failure. Name the callback `acknowledge`. Wire `SessionManagerService` and the module in `app.ts` (construct after `manifestService`, `lowerThirdService` and `platformService`; add to the module list; destroy on teardown; return from `buildApp` for the harness). Module unit tests: valid commands, null/primitive/array payloads, wrong `type`, numeric or object or oversize `sessionId`, missing acknowledgement function, ack shape, broadcast on bus event, initial state, all roles accepted.
  - _Requirements: 9.6, 11_

- [ ] 12. Backend integration tests (`tests/integration/gateway/session-manager.test.ts`):
  - Socket round trip for each command.
  - Edit the manifest and add a lower third, switch away and back: data restored. **Drift check:** after each mutation type (manifest update, add, edit, remove, activate/used flag), the stored session equals the working copy.
  - Switching force-clears an active lower third.
  - Template-derived lower thirds follow the loaded manifest and counts include them.
  - Live lock via the fake OBS (streaming and recording variants) and via fake platform states, including the delete-non-selected exception.
  - A second client receives state and the live manifest after a load; a reconnecting client receives current state.
  - Extend the harness: `resetServer` must call the service's `reset()` (the existing reset only calls `manifestService.clear()`, which keeps template ids, and never clears volunteer lower thirds), ordered so it does not write into the old session; `destroyServer` calls `destroy()`; add the service to the returned test context.
  - _Requirements: 3, 4, 8, 11, 13_

---

## Phase 3: Frontend

- [ ] 13. `SwipeableRow` (D6). Move `SwipeableRow.tsx`, its test and its CSS from `components/lower-thirds/` to `components/` (update the Lower Thirds imports; move the `.swipeable-*` rules out of `LowerThirdWidget.css` into `SwipeableRow.css`). Move `transition` and `touch-action` into CSS and convert the action panel widths to rem (keep only the computed `transform` inline, with the code-style comment). Render `.swipeable-content` before the action panels in the DOM; reveal on focus entering an action panel; close on focus leaving the row and on Escape; honor `prefers-reduced-motion`; keep `onOpen`/`forceClose`. Add the click guard (swallow a child click only after a real swipe, clear the flag after pointer-up, never swallow `event.detail === 0`; a click while a panel is open closes it and is swallowed). Give the duplicate "Go Live" action panel on Lower Thirds template rows `aria-hidden` and `tabIndex={-1}`. Add the WHY comments. Tests: a swipe does not trigger a child button click, a 4 to 8 px tap does, keyboard Enter after a swipe does, a tap while a panel is open only closes it, focus reveals, blur closes, Escape closes, Tab order is content then actions. Run the whole Lower Thirds unit suite, plus Playwright `swipeable-row.spec.ts` and `lower-third-widget.spec.ts`, and fix any order-dependent assertions. If the reorder causes a visual or test problem that cannot be fixed simply, stop and report before falling back to an opt-in prop.
  - _Requirements: 3.1, 6.1, 10.5, 10.8, 10.13_

- [ ] 14. Add `store/sessionManagerSlice.ts` (+ test), register it in `store/index.ts`, add `providers/socketModules/sessionManagerSocketModule.ts` (+ test) and register it in `SocketProvider.tsx`, add `hooks/useSessionManager.ts` (+ test: acknowledgement passthrough, `NOT_CONNECTED` with no socket, `TIMEOUT` after 5 seconds with fake timers, failure on disconnect while waiting, promise always settles). Define the frontend result type `SessionManagerCommandResult`. Add a header comment in the new slice and socket module saying how they differ from the existing `sessionManifest*` files.
  - _Requirements: 11.3, 11.4, 13.2, 13.5, 13.6_

- [ ] 15. Add `components/session-manager/sessionManagerLogic.ts` — `SessionActionName`, `formatLowerThirdCount`, `getLiveReason(obsState, platformStates)`, `getBlockedToastMessage`, `getLockStatusText`, `getResultToastMessage` (returns `{ message, severity }` or `null`), `needsDeleteConfirmation`, `needsDeleteAllConfirmation`, `formatDeleteAllTitle`. Unit tests with `it.each` for every outcome, code and Live combination (livestream wins), checking the exact strings in the requirements, including "That session no longer exists" (load), "Session already deleted" (delete), the limit toast with `maxSessions` from state, "Something went wrong. Try again.", the timeout wording for `create` and `delete-all`, and both status-line texts.
  - _Requirements: 2.4, 3.6, 3.9, 5.3, 5.4, 6.6–6.8, 6.11, 7.2–7.4, 8.3, 8.6, 13.5_

- [ ] 16. Add `SessionRow.tsx`: list item with `SwipeableRow`; row button with three lines (title line omitted when empty, truncating, full text in the accessible name); selected styling with check icon, `aria-current`, `data-state`; Delete action passed as `leftActions` with an icon and the word "Delete", `aria-label="Delete <Display Name>"`, and `aria-disabled` when delete is blocked. Non-selected rows keep their normal look while Live. Component tests: lines rendered/omitted, singular/plural, `aria-current`, accessible names, tap calls handler, a swipe does not call it, a tap while actions are open only closes them, blocked Delete still fires the handler, Tab order. The widget wires `onOpen`/`forceClose` so only one row is open at a time (`lower-thirds` Req 9.9).
  - _Requirements: 2, 3.1, 6.1, 6.2, 8.5, 10.1–10.3, 10.6, 10.8, 10.9_

- [ ] 17. Add `SessionManagerWidget.tsx` and `SessionManagerWidget.css`; add test IDs to `constants/testIds.ts` (widget, list, row, delete button, new button, delete-all button, lock status, loading); register `"session-manager"` in `widgetRenderer.tsx` (+ test). Behavior:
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

- [ ] 18. Verify the notification layer announces toasts (polite live region, no focus move). If it does not, add the live region in `NotificationLayer` with a test. Record the result in a comment on the toast call site.
  - _Requirements: 10.10_

---

## Phase 4: End-to-End, Docs & Release

- [ ] 19. Playwright (`playwright/e2e/session-manager-flow.spec.ts`) with payload factory `fixtures/payloads/sessionManager.ts` and shared routes `support/routes/sessionManager.ts`: create, load (toast and selection), delete with and without confirmation, delete all with confirmation, delete all over several empty rows (collapses), nothing to clear, Live lock (buttons greyed, toast on tap, status text, non-selected delete still works, platform `starting` locks), keyboard-only delete via Tab, 2-column layout keeps both buttons visible, and a mouse drag on a row does not load it. Run an axe scan if `@axe-core/playwright` is already a dependency. If not, ask before adding it. Add one line to `testing.md` "Domain Files" for the new payload and route domain.
  - _Requirements: all UI requirements_

- [ ] 20. Documentation (source of truth must match code):
  - `architecture.md`: §1 Scope (add Session Management), §2/§3 (Session Manager as a snapshot-based owner of the sessions list), §7 add the two socket events, and the §7 hot-reload table: add `SessionManagerService` as a subscriber of `BUS_TEMPLATES_CHANGED` ("recounts per-session lower-third totals"); note there is no new hot-reload event. Fix the existing drift: the "Future Releases" text-overlay bullet is duplicated and lower thirds shipped.
  - `docs/architecture-decisions/002-session-manager.md` (same format as 001: Status, Date, Context, Problem, Options Considered) capturing D1 (snapshot vs source of truth), D3 (synchronous guarded apply-then-commit load), D4 (`aria-disabled`), D6 (shared `SwipeableRow` fix and move), D7 (fresh sessions empty), D8 (Live signal: platform states in, `commandedState` out) and D9 (persistence is a two-way door).
  - `lower-thirds` spec: Risk 8 (swipe discovery) gains a note that `SwipeableRow` now has keyboard access and a click guard; Risk 5 (items lost on restart) and Req 4.4 and 4.5 (library in memory, `used` flag "until backend restart") gain a note that volunteer items and `used` flags now also live per session while template items start unused after each load; Req 9.8 gains a note that "volunteer-added items remain" applies to Clear All only, since loading a session swaps them.
  - `livestream-control-system` spec: reword Req 15.4 (and note on Req 2.2 that `replace()` only receives previously validated snapshots) so it says the manifest remains until the backend restarts, the operator clears it with Clear All, or a Session Manager action replaces it.
  - `dashboard-management` Req 1.2: add `session-manager` (and the existing `soundboard`) to the list of widget types.
  - `docs/setup.md`: add a section after "Configure the Sound Board" saying to add the widget through the grid editor and that sessions are in memory only (cite `livestream-control-system` Req 21).
  - `.kiro/steering/git-interactions.md`: say `npm run ci` also runs `test:e2e`.
  - _Requirements: 9.2, 13.7, documentation philosophy_

- [ ] 21. Run `npm run ci` from the repo root (redirect to a file; read the tail). All of lint, format, build, `test:coverage` and `test:e2e` must pass, and `prettier --check` must pass on the spec files. Mark all tasks complete in this file, commit to `main` with the required last line, and push.
  - _Requirements: all_
