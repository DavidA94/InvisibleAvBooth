# Design Document — Session Manager

## Overview

The Session Manager adds a list of in-memory **sessions** on the backend and a dashboard widget to drive it. A session is a saved copy of the live manifest plus the volunteer-created lower thirds. One session is always _selected_. Whatever the volunteer edits in the existing metadata modal or Lower Thirds widget is copied into the selected session automatically. Tapping another session loads its data into the live services.

The design goal is **no change to how the existing widgets work**. They keep editing the live manifest and library. The Session Manager sits beside them, listens to their events, and swaps their contents on load.

### What This Release Adds

- `SessionManagerService` (backend) and `SessionManagerModule` (socket).
- Small changes to existing services: `SessionManifestService.replace()`, `LowerThirdService.replaceVolunteerItems()`, `countResolvableTemplates()` and `runBatched()`, and a fix to the `requestMeasurement` timeout. That is two write methods, one read method and one batching helper.
- One shared live-protection rule, `computeLiveActivity` in `packages/shared`, used by Reset PTZ, Clear All and the Session Manager on both backend and frontend (D11).
- Shared types, constants, socket events, widget registry entry.
- `SessionManagerWidget` and a Zustand slice (frontend).
- An accessibility fix in the shared `SwipeableRow` (focus reveals actions, drag guard), which moves from `components/lower-thirds/` to `components/` because Lower Thirds and Session Manager both use it.

### What It Does Not Change

- No REST routes, no database tables, no migrations.
- Audio is not part of a session. Mixer state and board presets are untouched by loading, creating or deleting sessions.
- No dashboards are modified. An admin adds the widget through the grid editor.
- `SessionManifestService.clear()` and the empty-patch socket behavior stay as they are, except that `clear()` asks the shared live rule instead of its own cached OBS flags (D11).

---

## Key Decisions

### D1. Snapshot the working copy instead of making sessions the source of truth

| Option                                                                                                    | Pro                                                            | Con                                                                               |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **A. Snapshot (chosen).** Live services stay authoritative; Session Manager copies their state on events. | No change to existing emit paths or widgets. Fully reversible. | Two copies exist (working copy and stored session). A missed event would drift.   |
| B. Refactor the manifest and library services to read and write the selected session.                     | One copy only.                                                 | Touches every mutation path in two large services, plus tests. High blast radius. |

Chosen: A. Drift is prevented because each snapshot is a **whole-state replacement**, not a patch: the stored manifest is overwritten with the payload of the latest `BUS_SESSION_MANIFEST_UPDATED`, and the stored items are overwritten with the volunteer subset of the latest `BUS_LOWER_THIRD_STATE_CHANGED`. A missed event heals on the next one. A test asserts the stored session equals the working copy after every kind of mutation (Task 14).

The event bus is a Node `EventEmitter`, so `emit` runs listeners synchronously. The load sequence relies on that (see D3).

### D2. Store only volunteer lower thirds

Template-derived items are a pure function of (saved templates, manifest). Storing them would let a stored copy go stale when an admin edits a template. They are recomputed on load by the existing `recomputeTemplateItems()`. For counting a session that is **not** loaded, `LowerThirdService.countResolvableTemplates(manifest)` applies the same resolvability test to that session's manifest.

### D3. Loading is a synchronous, guarded, apply-then-commit sequence

```
SessionManagerService._applySession(target):
  previous = snapshot of the selected session's stored data      // for rollback
  this._applying = true
  try:
    lowerThirdService.runBatched(() => {                         // one LT state event for the whole load
      lowerThirdService.forceClear()                             // nothing on air from the old session
      manifestService.replace(target.manifest)                   // emits BUS_SESSION_MANIFEST_UPDATED → LT recomputes template items
      lowerThirdService.replaceVolunteerItems(target.items)
    })
    this.selectedId = target.id                                  // commit ONLY after every step succeeded
  catch error:
    log ERROR; restore `previous` the same way (still guarded); keep the old selection; return failure
    if the restore also throws: log ERROR again; copy the live manifest and volunteer items into the
      still-selected session, so the stored session matches what every client sees (Req 3.10)
  finally:
    this._applying = false
  this._emitState()
```

The snapshot handlers return immediately while `_applying` is true. Without the guard, the intermediate state (new manifest, old items) would be written into the newly selected session and corrupt it. Because emit is synchronous, the flag is reliable without any locking. If the bus ever becomes asynchronous, this breaks, and the unit test in Task 11 ("no corruption during load") is the tripwire. `replace()` and template recompute query SQLite (templates, KJV verse text), so they can throw. Committing the selection last, with a rollback, means a throw can never leave the selection pointing at a half-loaded session. Task 11 tests a `replace` that throws. `runBatched` defers `LowerThirdService.emitState()` until the callback ends, so clients receive one library update per load instead of three (the manifest still broadcasts separately, so a client can briefly show the new manifest beside the old library for milliseconds, which is accepted).

### D4. Live lock is enforced server-side, and the UI uses `aria-disabled`

The backend refuses blocked commands (Req 8.1) because a second tablet or a stale UI must not be able to swap data mid-stream. The UI also greys the buttons for clarity, but uses `aria-disabled="true"` rather than `disabled`. A native disabled button swallows the tap, so the volunteer would get no explanation. With `aria-disabled` the tap still fires and the handler shows the required toast. It also keeps the button in the tab order, so keyboard and screen-reader users find it and learn why it is unavailable.

### D5. Broadcast summaries, not contents

The selected session's full data already reaches clients through the existing manifest and lower-third streams. The Session Manager only needs to show name, title and count per row. Sending summaries keeps payloads small and avoids a third path that could disagree with the first two.

### D6. Fix `SwipeableRow` keyboard access once, in the shared component

Lower Thirds rows reveal actions by swipe only, which its spec accepts for Force Clear (`lower-thirds` Risk 8). The Session Manager cannot accept it for Delete (WCAG 2.1.1 and 2.5.1). Options were: (a) fork a keyboard-friendly row for sessions; (b) add an opt-in prop; (c) fix `SwipeableRow` for all callers. Chosen (c) because the change is additive and small (focus reveals, blur or Escape closes, content moves ahead of the action panel in DOM order so Tab reaches the row body first), and Lower Thirds benefits. The CSS already stacks `.swipeable-content` above the absolutely positioned action panel with `z-index: 1`, so reordering the DOM does not change the visuals. Risk: existing Lower Thirds tests may encode DOM order. Task 15 covers it.

### D7. Fresh sessions are empty

A new session has an empty manifest and carries nothing over from any other session (requirement owner's decision). With more than one existing session, "inherit from the current one" would be arbitrary. A fresh session is the same state as a freshly booted backend, so no new failure mode exists. Template pre-selection in the metadata modal is deliberately left alone: the modal reads the last-used template from per-device `localStorage` (`SessionManifestModal`), so tablets can differ. The owner accepted that a session reset and a server restart look the same in the modal.

### D8. Live signal: the shared rule (D11), with platforms included

`StreamingPlatformService.startAll()` reads the stream title, sets each platform to `starting`, creates the YouTube and Facebook broadcasts (a network round trip each, retried and slow on a bad day), and only then asks OBS to stream. OBS therefore reports `streaming: true` seconds after the volunteer pressed Start. A session load in that gap would give a broadcast titled for one session and an overlay for another. So Live includes every platform status except `idle` and `error`. `stopping` and `no_source` are included because a broadcast is still open in both: an unexpected relay drop moves a streaming platform to `no_source` while it waits for OBS, and a load in that window would swap the data of a broadcast that is about to resume. Both have a way out (Stop works on both), so neither can leave the lock stuck. This matches what Reset PTZ already used.

`ObsState.commandedState` is not used. `ObsService.startStream()` sets it together with `streaming`, after OBS returns, so it gives no earlier signal. Nothing clears it when the stream or recording is stopped inside OBS, or when the app's Stop call throws, so it can hold a lock with nothing live until the backend restarts. The case it was meant to cover, OBS dropping mid-stream, is already covered: the relay drops and the platforms go to `no_source`. A recording-only service unlocks when OBS drops, which is correct because the recording stopped with it.

The backend reads OBS and platform state when a command arrives instead of caching events, so a backend restart during a stream, or a platform removed by a hot reload, cannot leave a stale answer behind.

### D9. Persistence is a two-way door

Sessions stay in memory (Req 1.1). The summary-only socket contract (D5) means persisting later is a backend change only: store manifest and items per session id and load them at startup. Not done now because the live manifest and library are already in memory, and persisting sessions alone would let them disagree after a restart.

### D10. Other tablets are not notified

Only the tablet that sent a command shows a toast. Other tablets see the session list, the metadata and the lower thirds change, without a message.

Rejected alternative: a toast on every tablet. The existing `NotificationLayer` shows one toast at a time and a new toast closes the visible one, so the sender's tablet would flash one message and replace it with the next. It also has a same-millisecond id collision that can drop a toast (both recorded in `FOLLOWUP.md`). Working around that for one feature was more complexity than the notice was worth. A cross-device notification system for the whole app is a possible future follow-up (`FOLLOWUP.md`); the Session Manager should use it if it is built.

### D11. One live-protection rule for the whole system

Before this spec there were three rules: Reset PTZ (OBS streaming or recording, OBS `commandedState`, or any platform not `idle`/`error`), Clear All (OBS streaming or recording, from a cached flag) and the Session Manager. They locked at different moments for the same reason: something is on air or being recorded.

The rule now lives once, as a pure function in `packages/shared`:

```ts
export interface LiveActivity {
  livestream: boolean;
  recording: boolean;
}

/** Platform statuses are passed as plain strings so the backend `PlatformStatus` and the frontend `PlatformStreamState` both fit without a shared type move. */
export function computeLiveActivity(input: { obsStreaming: boolean; obsRecording: boolean; platformStatuses: readonly string[] }): LiveActivity;
```

- **Backend:** `app.ts` builds `getLiveActivity = () => computeLiveActivity({ obsStreaming: obs.streaming, obsRecording: obs.recording, platformStatuses: [...platformService.getPlatformStates().values()].map((p) => p.status) })` from `obsService.getState()` at call time, and injects it into `CameraService.setLiveActivityGuard` (as `() => live.livestream || live.recording`), `SessionManifestService` (constructor parameter, replacing its cached `BUS_OBS_STATE_CHANGED` flags) and `SessionManagerService`.
- **Frontend:** `CameraWidget`, `SessionManifestModal` and `SessionManagerWidget` call the same function with `obsState` and `platformStates` from the store. The frontend answer only drives appearance; the backend refuses.

A separate `LiveProtectionService` was considered and rejected: a pure function covers both sides with no new class, and the backend wiring is one closure.

Refusal messages and codes for Reset PTZ and Clear All are unchanged (Req 14.6). Behavior changes are listed in Req 14.7.

---

## Architecture

```
 Existing widgets ──edit──► SessionManifestService ──BUS_SESSION_MANIFEST_UPDATED──┐
 (metadata modal,           LowerThirdService ───────BUS_LOWER_THIRD_STATE_CHANGED─┤
  Lower Thirds)                   ▲   ▲                                            ▼
                                  │   │ replace()/replaceVolunteerItems()   SessionManagerService
                                  │   └──────────── load/delete-all/delete ───────── (sessions[], selectedId)
 getLiveActivity() (app.ts → computeLiveActivity, pulled per command) ────────────► (live lock)
 Templates ──BUS_TEMPLATES_CHANGED───────────────────────────────────────────────► (recount)
                                                                                     │ BUS_SESSION_MANAGER_STATE_CHANGED
                                                                                     ▼
                                                                         SessionManagerModule ──stc:session-manager:state──► clients
 clients ──cts:session-manager:command (select|create|delete|delete-all)──► SessionManagerModule ──► SessionManagerService
```

No existing service imports `SessionManagerService`. The service imports the two it must drive (`SessionManifestService`, `LowerThirdService`) through constructor injection, exactly as `LowerThirdService` already receives `SessionManifestService`.

---

## Shared Package Changes

### Types — `packages/shared/src/types/sessionManager.ts` (new)

```ts
export interface SessionSummary {
  id: string;
  /** Raw trimmed speaker; empty string when unset. The UI turns "" into "New Session". */
  speaker: string;
  /** Raw trimmed title; empty string when unset. The UI omits line 2 when "". */
  title: string;
  /** Volunteer items + resolvable template items. */
  lowerThirdCount: number;
  /** See Glossary "Session Data". Drives the confirmation modals. */
  hasData: boolean;
}

export interface SessionManagerState {
  sessions: SessionSummary[];
  selectedId: string;
  maxSessions: number;
}

export type SessionManagerCommand = { type: "select"; sessionId: string } | { type: "create" } | { type: "delete"; sessionId: string } | { type: "delete-all" };

export type SessionManagerErrorCode =
  "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | "SESSION_LIMIT_REACHED" | "SESSION_NOT_FOUND" | "INVALID_COMMAND" | "INTERNAL_ERROR";

export type SessionManagerOutcome =
  | { kind: "selected"; displayName: string }
  | { kind: "already-selected" }
  | { kind: "created" }
  | { kind: "deleted"; wasSelected: boolean; replacement: "neighbor" | "new" | "none"; displayName?: string }
  | { kind: "deleted-all" }
  | { kind: "nothing-to-clear" };

export type SessionManagerResult = { success: true; outcome: SessionManagerOutcome } | { success: false; code: SessionManagerErrorCode };
```

`displayName` in outcomes lets the toast say "Session deleted. Loaded Pastor Lee." without the client re-deriving it from a list that may have changed.

### Constants — `packages/shared/src/constants/sessionManager.ts` (new)

`MAX_SESSIONS = 20`, `NEW_SESSION_DISPLAY_NAME = "New Session"`, and a pure `getSessionDisplayName(speaker: string): string` used by both backend (outcomes, logs avoid names) and frontend.

### Socket events — `socketEvents.ts` (modified)

```ts
export const CTS_SESSION_MANAGER_COMMAND = "cts:session-manager:command" as const;
export const STC_SESSION_MANAGER_STATE = "stc:session-manager:state" as const;
```

### Widget registry — `widgetTypeRegistry.ts` (modified)

```ts
"session-manager": {
  displayName: "Session Manager",
  // 2×3: two columns fit the side-by-side Delete All/New buttons at the 2.75rem touch minimum;
  // three rows fit the title bar, at least two session rows, and the pinned button row.
  minColSpan: 2, maxColSpan: null, minRowSpan: 3, maxRowSpan: null,
},
```

---

## Backend

### Event bus

New in `eventBus/types.ts`: `BUS_SESSION_MANAGER_STATE_CHANGED` with payload `SessionManagerState`. A `SessionManagerEventMap` lives in `gateway/modules/sessionManager/types.ts` and is intersected into `EventMap` (the documented pattern).

### Changes to existing services (small, additive)

**`SessionManifestService.replace(manifest: SessionManifest): void`**
Sets the manifest wholesale (a copy), recomputes interpolation, emits `BUS_SESSION_MANIFEST_UPDATED`. It exists because `update()` merges (cannot remove keys) and `clear()` preserves template ids (the wrong behavior for load). It does **not** check Live. The caller (`SessionManagerService`) owns that rule, because `replace` is not user-facing.

**`LowerThirdService.replaceVolunteerItems(items: LowerThirdItem[]): void`**
Cancels pending measurement timers for removed items, drops all `source === "volunteer"` library entries, appends copies of the given ones, requests measurement for Scripture items with `pages === null` when the overlay is connected, emits state. Template items are untouched (they follow the manifest), so after a load the library is template items first, then volunteer items in saved order (Req 3.2). It refuses nothing, and assumes the caller already force-cleared. It does not touch `active`.

**`LowerThirdService.countResolvableTemplates(manifest: SessionManifestFields, templates: MetadataTemplateRow[]): number`**
Counts the templates that would produce a library item for this manifest. It and `buildTemplateItem` share one private predicate (`_templateProducesItem`), so the count and the library cannot disagree. The predicate keeps the existing token checks, trims the speaker and title (matching `computeManifestReady`, so a whitespace-only speaker no longer counts as present), and returns false for a Scripture-type template when the manifest has no scripture (which `buildTemplateItem` already refuses). This tightens `isTemplateResolvable` for whitespace-only values, which the existing manifest-ready logic already treats as empty. It changes the live library on purpose: a whitespace-only speaker or title stops producing template lower thirds with blank text (Req 2.5). It takes the template list as a parameter so `SessionManagerService` reads `MetadataTemplateDao.getLowerThirdTemplates()` once per state build, cached until `BUS_TEMPLATES_CHANGED`. Lower-third state events fire often, and a per-session query (up to 20) on each one would be wasted work.

**`LowerThirdService.runBatched(callback: () => void): void`**
Runs the callback with `emitState()` deferred, then emits once if anything asked for an emit. Re-entrant calls join the outer batch. Exceptions still end the batch and emit, so listeners are never left with a stale view.

**`LowerThirdService.requestMeasurement` timeout fix**
The timeout callback shadows `item` (`this.library.find((item) => item.id === item.id)`), so it always tests the first library item. When that item already has pages, the single-page fallback never runs for the item that timed out, and a Scripture lower third can stay unmeasured forever. The fix compares against the requested item's id. Session loading makes this reachable (many measurements at once), and Req 4.6 forbids measurement failures across swaps.

Measurement across swaps: `replaceVolunteerItems` clears timers for removed items and requests measurement for every kept Scripture item whose `pages` is null when the overlay is connected. Template items are measured by the existing `recomputeTemplateItems`, which also clears the timers of template items it drops. When the overlay is not connected, the existing overlay-connect handler sends all pending measurements; those items stay "Scripture · Pending" until the overlay answers (Req 4.6). Late results for items no longer in the library hit `reportPages`, which ignores unknown ids, and the timeout callback returns early when its item is gone, so it never logs a false "timed out" warning.

### `SessionManagerService`

`packages/backend/src/services/sessionManagerService.ts`. Regular class (stateful), constructor-injected: `manifestService`, `lowerThirdService`, `getLiveActivity` (the shared rule, D11) and `templateDao` (`MetadataTemplateDao`, for the template list used by counts; `LowerThirdService` keeps its own DAO private, and reaching through it would add a getter for one caller). Subscribes to `BUS_SESSION_MANIFEST_UPDATED`, `BUS_LOWER_THIRD_STATE_CHANGED`, `BUS_TEMPLATES_CHANGED`. Has `destroy()` that unsubscribes (needed by the integration harness).

```ts
interface StoredSession { id: string; manifest: SessionManifest; items: LowerThirdItem[]; }

class SessionManagerService {
  // public (called by the socket module)
  getState(): SessionManagerState
  select(sessionId: string, actor: JwtPayload): SessionManagerResult
  create(actor: JwtPayload): SessionManagerResult
  delete(sessionId: string, actor: JwtPayload): SessionManagerResult
  deleteAll(actor: JwtPayload): SessionManagerResult
  reset(): void   // test harness only: replace({}), no volunteer items, one empty selected session; runs under the `_applying` guard so it is not auto-saved into the old session
  destroy(): void

  // `_` prefix = testable internals (testing.md "Private by Convention")
  _liveBlock(): "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | null
  _hasData(session: StoredSession): boolean
  _summarize(session: StoredSession): SessionSummary
  _pickNeighbor(removedIndex: number): number
  _applySession(session: StoredSession): void   // D3
  _onManifestUpdated / _onLowerThirdState / _onTemplatesChanged
}
```

Command rules, in the order they are evaluated:

| Command      | Order of checks                                                                                      | Effect                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `select(id)` | not found → `SESSION_NOT_FOUND`; already selected → `already-selected` (no Live check); Live → block | Select, `_applySession`                                                                                                        |
| `create`     | Live → block; count ≥ max → `SESSION_LIMIT_REACHED`                                                  | Append empty, select, `_applySession`                                                                                          |
| `delete(id)` | not found → `SESSION_NOT_FOUND`; if `id` is selected and Live → block                                | Non-selected: remove. Selected: remove, pick neighbor (next, else previous), or create empty if list is empty; `_applySession` |
| `delete-all` | Live → block; exactly one session and it has no data → `nothing-to-clear`                            | Replace list with one empty session (also when several empty sessions exist), select, `_applySession`                          |

Live check precedes "nothing to clear" (Req 7.6). `select` and `create` pick the target, call `_applySession(target)`, and only then commit the selection and list change (D3). Already-selected precedes the Live check (Req 3.7).

`_liveBlock()` calls the injected `getLiveActivity()` (D8, D11). A livestream wins over recording.

Snapshot handlers (D1):

```ts
_onManifestUpdated({ manifest }) { if (this._applying) return; selected.manifest = { ...manifest }; this._emitState(); }
_onLowerThirdState({ library })  { if (this._applying) return; const items = library.filter(volunteer); if (!sameItems(items, selected.items)) selected.items = structuredClone(items); this._emitState(); }
```

Every handler body is wrapped in try/catch: a throw is logged at ERROR and swallowed, because the event bus is a synchronous `EventEmitter` and an exception here would otherwise propagate into `LowerThirdService.activate()` or the manifest update that emitted the event (Req 11.9). A missed snapshot heals on the next event (D1).

`_emitState()` refreshes the template cache if `BUS_TEMPLATES_CHANGED` marked it stale, builds the summaries (reading the cached template list once, caching per-session counts so unchanged sessions are not recounted) and emits `BUS_SESSION_MANAGER_STATE_CHANGED` only if the serialized state differs from the last one emitted. Lower-third state events fire on every animation phase and overlay heartbeat, and clients must not be spammed with identical session lists.

Counting: for every session, `lowerThirdCount = items.length + countResolvableTemplates(manifest, templates)`. Using the same formula for the selected session avoids a special case. It matches the live library length (volunteer + resolvable template items), which a test asserts (except an on-air template item that stopped resolving, Req 2.5).

`_hasData`: trimmed `speaker` or `title` non-empty, `scripture` present, or `items.length > 0`.

IDs use `createId()` from `@paralleldrive/cuid2` (already a dependency).

Logging per Req 12; names are not logged.

### `SessionManagerModule`

`gateway/modules/sessionManager/sessionManagerModule.ts`, implements `SocketModule` like `LowerThirdModule`:

- `register(io)`: subscribe `BUS_SESSION_MANAGER_STATE_CHANGED` → `io.emit(STC_SESSION_MANAGER_STATE, state)`.
- `registerSocket(auth)`: `socket.on(CTS_SESSION_MANAGER_COMMAND, (command, acknowledge) => ...)`. Validates the payload fully before acting or logging (object, allowed `type`, string `sessionId` of bounded length; anything else → acknowledge `INVALID_COMMAND`, no throw; a missing acknowledgement function → ignore), dispatches to the service inside try/catch, and acknowledges the `SessionManagerResult` (an exception becomes a generic failure acknowledgement). The callback parameter is named `acknowledge`, not `ack` (code-style: no abbreviations).
- `emitInitialState(auth)`: `socket.emit(STC_SESSION_MANAGER_STATE, service.getState())`.

Registered in `app.ts` next to `LowerThirdModule`. All authenticated roles are allowed (no role check).

---

## Frontend

### Store — `store/sessionManagerSlice.ts`

`sessionManagerState: SessionManagerState` (default: empty list, `selectedId: ""`, `maxSessions: MAX_SESSIONS`). `selectedId === ""` means "first state not received yet": the widget shows a loading state and disables commands (Req 9.7). `setSessionManagerState` replaces the whole state. Added to the combined store in `store/index.ts` (existing slice pattern).

### Socket module — `providers/socketModules/sessionManagerSocketModule.ts`

Registers `STC_SESSION_MANAGER_STATE` → `setSessionManagerState`. Added to `SocketProvider`.

### Hook — `hooks/useSessionManager.ts`

Same shape as `useLowerThirdState`: returns `{ state, sendCommand }`, where `sendCommand` wraps `socket.emit(CTS_SESSION_MANAGER_COMMAND, command, acknowledge)` in a promise. Unlike `useLowerThirdState` it never leaves the promise unresolved: it resolves a frontend-only failure when there is no socket (`NOT_CONNECTED`), when 5 seconds pass without an acknowledgement (`TIMEOUT`, same as the metadata modal's `ACK_TIMEOUT`), or when the socket disconnects while waiting. The result type is `SessionManagerCommandResult = SessionManagerResult | { success: false; code: "NOT_CONNECTED" | "TIMEOUT" }` (frontend only, not part of the shared union). Req 13.5 maps all three to the generic failure path. The widget does not request state again on failure: the backend already broadcasts every change, and `cts:request:initial:state` would make every module resend its full state.

### Pure logic — `components/session-manager/sessionManagerLogic.ts`

All message building lives here so it is unit-testable without rendering:

- `type SessionActionName = "load" | "create" | "delete-all" | "delete-selected"` (the four Blocked Actions of Req 8.3).
- `formatLowerThirdCount(count): string`
- `getLiveReason(activity: LiveActivity): "livestream" | "recording" | null` (the widget gets `activity` from `useLiveActivity()`, which wraps the shared `computeLiveActivity`; appearance only)
- `getBlockedToastMessage(action: SessionActionName, reason): string`
- `getLockStatusText(reason): string` (the two Req 8.6 texts)
- `getResultToastMessage(command, result, context): { message: string; severity: "info" | "warning" | "error" } | null` (maps every outcome and code to its Req text and severity; returns `null` for `already-selected`)
- `needsDeleteConfirmation(summary): boolean` (= `summary.hasData`)
- `needsDeleteAllConfirmation(state): boolean` (= any `hasData`)
- `formatDeleteAllTitle(count): string` (`Delete all sessions (N)?`)

### Components — `components/session-manager/`

| File                         | Responsibility                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SessionManagerWidget.tsx`   | `WidgetContainer`, scrollable list, live-lock status line, pinned Delete All/New row, both `ConfirmationModal`s, pending state, toasts. ~150 lines; split if it grows. |
| `SessionRow.tsx`             | One row: `SwipeableRow` wrapping the row button (3 lines) with a Delete action. Receives `summary`, `isSelected`, `isDeleteBlocked`, callbacks.                        |
| `SessionManagerActions.tsx`  | The pinned footer: Live status line (`role="status"`), Delete All and New as native buttons with `aria-disabled`.                                                      |
| `useSessionCommandRunner.ts` | One command at a time (ref guard), result → toast via `getResultToastMessage`, unique toast ids (counter), frontend logging of unexpected failures.                    |
| `SessionManagerWidget.css`   | Layout, selected styling, pinned footer, aria-disabled look, focus ring, reduced-motion.                                                                               |

Rules followed from `code-style.md`: no inline styles, `data-testid` constants added to `constants/testIds.ts` (`TEST_ID_SESSION_MANAGER_WIDGET`, `..._LIST`, `..._ROW`, `..._DELETE_BUTTON`, `..._NEW_BUTTON`, `..._DELETE_ALL_BUTTON`, `..._LOCK_STATUS`), `data-state` on rows (`selected` | `idle`) and on buttons (`blocked` | `pending` | `idle`), no abbreviations, `rem` units only.

Registered in `widgetRenderer.tsx` under `"session-manager"`.

### Toasts

Uses the existing `addNotification({ id, level: "toast", severity, message })` path (same as `SoundBoardWidget`; `id` is required, built as `session-manager-${Date.now()}`). Severity comes from `getResultToastMessage`: `info` for success, `warning` for Blocked Actions, `error` for generic failures. Only the client that sent the command shows a toast; other clients only see the list update (D10).

### Live state in the widget

`const obsState = useStore((s) => s.obsState); const platformStates = useStore((s) => s.platformStates);` (the OBS slice holds `streaming` and `recording` inside `obsState`; each `platformStates` entry holds its status in `.state`). The widget computes `getLiveReason` once per render and passes it to the button and row props. This drives appearance and the status line only; it never prevents a command from being sent.

### Handler flow (New, as an example)

```
onNew():
  if pending → return
  setPending("create"); result = await sendCommand({type:"create"}); setPending(null)
  show(getResultToastMessage(...))
```

The widget always sends the command. The backend owns the Live and limit rules and its answer drives the toast, so a stale client store (missed event, reconnect race) can never lock the volunteer out of a command the backend would accept. The client's own Live and limit state only decide how the buttons look and what the status line says. A command that gets no answer within 5 seconds, or loses its socket, ends as a failure and clears the pending state (Req 13.5, 13.6).

### Focus management

After a successful delete, the widget focuses the selected row's button via a ref map. The shared `Modal` does not manage focus (Req 10.12 known gap), so the widget itself refocuses the control that opened a modal when it closes. After Delete All, focus returns to the Delete All button (Req 10.11).

### `SwipeableRow` changes (D6)

1. Move the component and its test from `components/lower-thirds/` to `components/`, since it is no longer Lower Thirds only. Update the Lower Thirds imports.
2. Render `.swipeable-content` **before** the action panels in the DOM (visual order unchanged thanks to absolute positioning and `z-index`).
3. `onFocus` on an action panel reveals that side. `onBlur` (focus leaving the whole row) closes it. `keydown` Escape on the row closes revealed actions.
4. Respect `prefers-reduced-motion` for the 200 ms transition. The `transition` and `touch-action` styles move into CSS (an inline `transition` cannot be overridden by a media query), and the action panel widths become `rem`. Only the computed `transform` stays inline, with the code-style comment.
5. Move the `.swipeable-*` rules out of `LowerThirdWidget.css` into a `SwipeableRow.css` imported by the component, so Session Manager does not depend on a Lower Thirds stylesheet.
6. Callers keep the existing `onOpen` and `forceClose` props, and gain an optional `onClose` (called whenever revealed actions close, for any reason). `SessionManagerWidget` tracks the open row with `onOpen`/`onClose` and passes `forceClose={openRowId !== id}`, so only one row is open at a time and a tap on another row only closes it (`lower-thirds` Req 9.9, Req 3.1).
7. Click handling for children (the row button): a child's `onClick` runs before the wrapper's `handleContentClick`, so the existing `didDrag` check cannot stop it. The component adds a capture-phase click guard that swallows a click only when the pointer actually swiped (offset beyond `MIN_DISTANCE_PX`, or a panel just opened), never for a plain tap with a few pixels of finger drift. The flag is cleared on pointer-up after a tick, so it cannot linger. Clicks with `event.detail === 0` (keyboard Enter/Space, assistive technology) are never swallowed. While any panel is revealed, a click on the content closes the panel and is swallowed (`lower-thirds` Req 9.9: tapping elsewhere closes it), so a tap meant to dismiss Delete never loads a session.
8. The duplicate action panel Lower Thirds renders for template rows ("Go Live" in both panels) gets `aria-hidden` and `tabIndex={-1}` on the second copy, so D6 does not add a second identical Tab stop to existing screens.
9. Delete is passed as `leftActions` (the panel revealed by swiping left, which sits on the right edge; the prop names describe the swipe direction, not the edge).

Any new props are optional. Existing callers keep working.

---

## Feature Lifecycle (AGENTS.md mandatory questions)

| #   | Question                     | Answer                                                                                                                                                                                                    |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Interaction                  | Touch UI: tap row (load), swipe or focus to reach Delete, Delete All and New buttons, two confirmation modals, toasts.                                                                                    |
| 2   | Access                       | Appears on any dashboard where an admin placed the widget. Min 2×3.                                                                                                                                       |
| 3   | Set up for access            | Admin adds "Session Manager" in the grid editor. No credentials, devices, or migration.                                                                                                                   |
| 4   | Prerequisites                | Authenticated socket. OBS state in store (for Live). Nothing else; the backend creates the first session itself.                                                                                          |
| 5   | Who manages                  | Volunteers operate it. Admins place it on a dashboard.                                                                                                                                                    |
| 6   | First time vs. normal use    | First time: one "New Session" row, selected. Normal: several named rows. No tutorial; row text shows what each is.                                                                                        |
| 7   | Failure                      | Live → toast + greyed buttons. Stale id → "That session no longer exists" (the list is already current). Disconnect → widget overlay. Backend restart → one empty session. Unknown error → generic toast. |
| 8   | Where state lives            | Backend memory (sessions, selection). Zustand mirror on each client. Nothing persisted.                                                                                                                   |
| 9   | Permissions                  | All authenticated roles.                                                                                                                                                                                  |
| 10  | How the user knows it worked | Selected row moves and shows a check; metadata and lower-thirds widgets change; toast text confirms each action on the tablet that did it.                                                                |

---

## Risks and Mitigations

| Risk                                                                                                                    | Mitigation                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Volunteer taps a session mid-service and swaps on-screen data (highest-impact failure).                                 | Backend Live lock (Req 8), visible lock text, greyed controls, and force-clear on load so a leftover graphic cannot linger.                                                                                        |
| Volunteer taps Delete All by mistake and loses prepared sessions.                                                       | Confirmation modal whenever any data exists, red button apart from New, labeled "Delete all".                                                                                                                      |
| Snapshot drift or load corruption (D1, D3).                                                                             | Whole-state replacement, `_applying` guard, tripwire tests, property test on invariants.                                                                                                                           |
| Start-to-OBS-streaming gap (platform broadcasts are created before OBS streams, taking seconds).                        | Live includes every platform status except `idle`/`error` (D8). Only a no-platform start and a recording-only OBS drop stay open (Req 8.8).                                                                        |
| Reset PTZ, Clear All and Session Manager lock at different moments.                                                     | One shared rule, `computeLiveActivity`, on backend and frontend (D11, Req 14).                                                                                                                                     |
| A bus handler or load step throws and breaks Lower Thirds on air or corrupts a session.                                 | Handlers catch and log; load is apply-then-commit with rollback, and a failed rollback re-syncs the selected session (D3, Req 3.10, 11.9).                                                                         |
| `SwipeableRow` DOM reorder breaks Lower Thirds tests or layout.                                                         | Task 15 runs the full Lower Thirds suite plus a Playwright check; fallback is the opt-in prop (option b in D6).                                                                                                    |
| Backend restart wipes prepared sessions.                                                                                | Accepted and documented (Req 13.1, D9). Easy to extend with persistence later.                                                                                                                                     |
| Date token: `{Date}` is computed each time a session loads, so a session always shows the date of the day it is loaded. | By design: the title should match the day it goes live. Separate known issue: the date uses the UTC day, which can read as tomorrow on an evening service in a US time zone. To be fixed later, outside this spec. |
| Toasts may not be announced to screen readers.                                                                          | Task 20 verifies the notification layer's live region and adds one if missing.                                                                                                                                     |

---

## Testing Strategy

- **Backend unit** (`sessionManagerService.test.ts`): each command and its check order; Live lock for each command; `_hasData`; `_pickNeighbor`; snapshot handlers; guard during load; count formula equals live library length (except an on-air, no-longer-resolvable template item); de-duplicated state emission. `it.each` tables for the rule matrix.
- **Property-based** (fast-check, same file): for any random sequence of commands and events, the invariants in Req 11.8 hold.
- **Existing service tests**: `replace()`, `replaceVolunteerItems()`, `countResolvableTemplates()`.
- **Backend integration** (`tests/integration/gateway/session-manager.test.ts`): socket round trip; edit manifest → switch → switch back → data restored; force-clear on load; Live lock via the fake OBS; second client receives state; reconnect.
- **Frontend unit**: `sessionManagerLogic` (all messages), `SessionRow`, `SessionManagerWidget` (pinned buttons, modals, `aria-disabled` taps still toast, pending), `SwipeableRow` focus reveal, slice.
- **Accessibility checks**: component tests for names, `aria-current`, tab order; Playwright keyboard-only flow; axe scan in the e2e flow (if `@axe-core/playwright` is not installed, ask before adding a dependency).
- **Library order**: after a load, template items come first, then volunteer items in saved order (Req 3.2).
- **Click guard**: a pointer swipe on a row does not select it; a plain tap, including one that drifts 4 to 8 px, does; keyboard Enter/Space after a swipe does; a tap while a panel is open only closes it.
- **Measurement**: a Scripture item keeps or regains its page breakdown across load, swap and swap-back, including a timeout when another library item already has pages, and a late result for a removed item is ignored.
- **Failure safety**: a throwing `replace` leaves the previous session selected and unchanged; a restore that also throws re-syncs the selected session from the live services; a throwing bus handler does not break Lower Thirds.
- **Live signal** (`computeLiveActivity`, shared): every platform status except `idle`/`error` sets `livestream`; OBS streaming sets `livestream`; OBS recording sets `recording`; `commandedState` is ignored. Backend: OBS already streaming before the service is constructed still locks; a removed platform does not leave the lock on. Reset PTZ and Clear All lock and unlock at the same moments as the Session Manager.
- **Playwright e2e** (`session-manager-flow.spec.ts`): the flows listed in Task 21 (create, load, delete with and without confirm, delete all, nothing to clear, Live lock including a platform-driven lock, keyboard-only delete, 2-column layout, drag guard). Payload factory `fixtures/payloads/sessionManager.ts`, routes `support/routes/sessionManager.ts`.
- Coverage thresholds in `testing.md` apply (90% lines and statements, 85% branches).
