# ADR-002: Session Manager and Shared Live Protection

**Status:** Accepted
**Date:** 2026-12-17
**Context:** Session Manager feature (spec: `session-manager`)

---

## Problem

The system holds exactly one working session: the manifest (speaker, title, scripture, template choices) and the lower-third library. On a day with several services there was no way to prepare each one ahead of time, no way to start clean without losing what was prepared, and no quick way to remove all lower thirds. Volunteers needed to save several sessions, load one with a tap, and wipe everything at the end of the day, without risking the broadcast while live.

At the same time, three features refused actions "while live" with three different rules (Reset PTZ, Clear All, and the new Session Manager), so they locked at different moments for the same reason.

---

## Decisions and Options Considered

### D1. Snapshot the working copy instead of making sessions the source of truth

- **Option A (chosen): snapshot.** The live manifest and library stay authoritative. `SessionManagerService` copies them into the selected session on every change event and swaps a saved session in on load. Each snapshot is a whole-state replacement, so a missed event heals on the next one.
  - Pros: no change to existing emit paths or widgets; fully reversible.
  - Cons: two copies exist; mitigated by whole-state replacement and a drift test after every mutation type.
- **Option B: sessions as the source of truth.** Refactor both services to read and write the selected session.
  - Rejected: touches every mutation path in two large services and their tests; high blast radius.

Only volunteer lower thirds are stored. Template items are a function of (saved templates, manifest), so they are recomputed on load and never go stale when an admin edits a template.

### D3. Loading is a synchronous, guarded, apply-then-commit sequence

A load force-clears the overlay, replaces the manifest, then swaps the volunteer items, inside `LowerThirdService.runBatched` so clients get one library update. An `applying` flag makes the snapshot handlers ignore the events the load itself causes. This relies on the event bus being a synchronous `EventEmitter`; a unit test is the tripwire if that ever changes. The selection is committed only after every step succeeded; on a throw the previous session is restored, and if the restore also throws, the still-selected session is re-synced from the live services.

### D4. `aria-disabled`, not `disabled`, for locked controls

A native disabled button swallows the tap, so a volunteer would get no explanation. `aria-disabled` keeps the button focusable and tappable; the handler sends the command and the backend's refusal produces the "cannot be done while a livestream is in progress" toast. The backend enforces the lock regardless of what any client shows.

### D6. Keyboard access fixed once, in the shared `SwipeableRow`

Delete is a swipe action, which alone fails WCAG 2.1.1 and 2.5.1. Options were a fork for sessions, an opt-in prop, or a fix for every caller. The shared component was fixed (content first in DOM order, focus reveals actions, blur/Escape close, a capture-phase click guard so a swipe never activates the row button while keyboard activation always does) and moved to `components/`. Lower Thirds rows gain the same access.

### D7. Fresh sessions are empty

A new session inherits nothing, not even template selections. With several sessions, "inherit from the current one" would be arbitrary. A fresh session looks exactly like a freshly started backend.

### D8 / D11. One live-protection rule for the whole system

`computeLiveActivity` in `packages/shared` is the single rule: livestream = OBS streaming, or any platform status other than `idle`/`error`; recording = OBS recording.

- Platforms count because stream start creates the YouTube/Facebook broadcasts before OBS is asked to stream, so OBS alone reports not-live for seconds after Start. `stopping` and `no_source` count because a broadcast is still open; both have a way out (Stop), so neither can strand the lock.
- OBS `commandedState` is **not** used: it is set only after OBS confirms a start (no earlier signal), and nothing clears it when the output is stopped inside OBS or the app's Stop call fails, so it could hold a lock with nothing live until a restart. OBS dropping mid-stream is already covered by the platforms going to `no_source`.
- The backend builds one `getLiveActivity()` in `app.ts`, read at call time (never cached), for Reset PTZ, Clear All and the Session Manager. The frontend uses the same function via `useLiveActivity()`.
- A separate `LiveProtectionService` was rejected: a pure function covers both sides with no new class.
- Consequences: Clear All is now also locked while a platform is starting/streaming/recovering/stopping/no_source; Reset PTZ is no longer locked by a leftover `commandedState` alone.

### D9. Persistence is a two-way door

Sessions are in memory; a restart leaves one empty session, matching the live services, which also restart empty. Clients only see summaries, so persisting later is a backend-only change.

### D10. Other tablets are not notified

Only the tablet that acted shows a toast; others see the list change silently. A toast on every tablet was rejected: the existing `NotificationLayer` shows one toast at a time and a new toast closes the visible one, and `Date.now()` ids can collide and drop a toast. A system-wide cross-device notification mechanism is a recorded follow-up (`FOLLOWUP.md`).

---

## Consequences

- New backend service and socket module; two write methods, one read method and one batching helper on existing services; no REST or database change.
- One rule for live protection that every future guard must use (`architecture.md` §4 "Live Protection").
- Accepted risks are listed in the `session-manager` requirements ("Accepted Risks and Deferred Decisions").
