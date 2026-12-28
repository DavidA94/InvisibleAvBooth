# Implementation Tasks — Lower Thirds

Tests are part of each task's definition of done. Unit tests follow the unit or component they cover. Integration tests exercise the full path from socket command to overlay response.

---

## Phase 1: Shared Infrastructure & Database

- [x] 1. Add shared types — `LowerThirdItem`, `LowerThirdState`, `LowerThirdCommand`, `AnimationPhase`, `LowerThirdType`, `LowerThirdStyle`, `PageBreakdown`, `PageInfo`, `TitleContent`, `TitleSubtitleContent`, `ScriptureContent`, `VerseData`, `AddLowerThirdInput`, `EditLowerThirdInput` to `packages/shared/src/types/`
  - _Requirements: 4, 5, 6, 7, 8_

- [x] 2. Add socket event constants — `CTS_LOWER_THIRD_COMMAND`, `STC_LOWER_THIRD_STATE`, `STO_LOWER_THIRD_SHOW`, `STO_LOWER_THIRD_DISMISS`, `STO_LOWER_THIRD_PUSH_UP`, `STO_LOWER_THIRD_PAGE`, `STO_LOWER_THIRD_STATE`, `STO_LOWER_THIRD_MEASURE`, `STO_LOWER_THIRD_FORCE_CLEAR`, `OTS_LOWER_THIRD_PHASE`, `OTS_LOWER_THIRD_RESOLUTION`, `OTS_LOWER_THIRD_PAGES` to `packages/shared/src/constants/socketEvents.ts`. Update header comment to document `STO_`/`OTS_` prefixes.
  - _Requirements: 8_

- [x] 3. Add `BUS_LOWER_THIRD_STATE_CHANGED` constant and `LowerThirdEventMap` to backend EventBus types. Extend root `EventMap`.
  - _Requirements: 4, 8_

- [x] 4. Database migration — extend `metadata_templates` table: add `lowerThirdType` and `autoDismissMs` columns, expand `category` CHECK constraint to include `'lower_third'`. Implement detect-and-recreate migration in `applySchema()`.
  - _Requirements: 3_

- [x] 5. Write unit tests for migration — verify existing title/description templates survive migration, new columns are nullable, CHECK constraint accepts `'lower_third'` category.
  - _Requirements: 3_

---

## Phase 2: Backend Service & DAO

- [x] 6. Extend `MetadataTemplateDao` — expand `TemplateCategory` type, add `getByCategory('lower_third')` support, add canonical JSON normalization on write for lower-third templates, add duplicate detection for lower-third category.
  - _Requirements: 3_

- [x] 7. Write unit tests for DAO lower-third support — canonical JSON storage, duplicate detection, CRUD with new columns, existing title/description methods unaffected.
  - _Requirements: 3_

- [x] 8. Extend admin template routes — accept `lowerThirdType` and `autoDismissMs` fields for lower-third category, validate JSON formatString structure per type, validate tokens within JSON values.
  - _Requirements: 3_

- [x] 9. Write unit/integration tests for admin template routes — create/update/delete lower-third templates, validation rejects unknown tokens in JSON, duplicate detection works on canonical form.
  - _Requirements: 3_

- [x] 10. Create `LowerThirdService` — constructor with DAO + Database + SessionManifestService deps, library management (add/remove/edit), template-derived item computation, KJV verse lookup, `BUS_SESSION_MANIFEST_UPDATED` subscription.
  - _Requirements: 4, 3_

- [x] 11. Add activation and dismiss logic to `LowerThirdService` — activate from library, push-up transition detection, dismiss with phase tracking, Force Clear (bypass lock).
  - _Requirements: 4, 9_

- [x] 12. Add auto-dismiss timer logic — start on activate, cancel on manual dismiss/push-up/force-clear, timer isolation (never dismiss wrong item), phase transition on fire regardless of overlay connectivity.
  - _Requirements: 4_

- [x] 13. Add transition lock and 5-second fallback — lock on `showing`/`dismissing`, unlock on `visible`/`hidden`, Force Clear bypass, fallback timer advances phase and emits warning notification.
  - _Requirements: 4_

- [x] 14. Add scripture measurement tracking — pending measurements list, cache page breakdowns, 10-second measurement timeout with single-page fallback.
  - _Requirements: 7_

- [x] 15. Add page navigation — `pageNext`/`pagePrevious` methods, reject during transition lock, emit state change.
  - _Requirements: 7, 5_

- [x] 16. Write unit tests for `LowerThirdService` — all state transitions, timer lifecycle, transition lock enforcement, Force Clear bypass, template resolution, library computation, measurement caching, page navigation, manifest change handling.
  - _Requirements: 4, 7, 9_

---

## Phase 3: Backend Socket Gateway & REST

- [x] 17. Create `LowerThirdModule` (default namespace) — implements `SocketModule`, handles `CTS_LOWER_THIRD_COMMAND`, emits `STC_LOWER_THIRD_STATE` on bus event, `emitInitialState` with full state including `autoDismissAt`.
  - _Requirements: 8_

- [x] 18. Create overlay namespace handler (`registerOverlayNamespace`) — unauthenticated `/overlay` namespace, single-client enforcement (forcibly disconnect previous), initial state with `skipEntrance`, pending measurements on connect, phase/resolution/pages event handlers, disconnect handling.
  - _Requirements: 8, 1_

- [x] 19. Register `LowerThirdModule` in `SocketGateway` and `registerOverlayNamespace` in `buildApp`. Wire `LowerThirdService` into `AppContext`.
  - _Requirements: 8_

- [x] 20. Create overlay log route — `POST /api/overlay/logs`, unauthenticated, rate-limited (10 req/min per IP), max 10 entries/batch, 1KB/entry limit with 413 response and device info logging. Mount without auth middleware.
  - _Requirements: 8_

- [x] 21. Add resolution telemetry handling — `LowerThirdService.handleResolutionReport()`, emit/clear Banner notification for resolution mismatch.
  - _Requirements: 2_

- [x] 22. Write unit tests for `LowerThirdModule` — command dispatch, ack responses, initial state emission.
  - _Requirements: 8_

- [x] 23. Write integration tests for overlay namespace — connection/disconnection, single-client enforcement, phase reporting, measurement flow, initial state with skipEntrance.
  - _Requirements: 8, 1_

---

## Phase 4: Frontend — Store, Socket Module, Widget

- [x] 24. Create `lowerThirdSlice` — `LowerThirdState` + `setLowerThirdState` action. Add to combined store.
  - _Requirements: 5_

- [x] 25. Create `lowerThirdSocketModule` — register `STC_LOWER_THIRD_STATE` listener, wire to store.
  - _Requirements: 5, 8_

- [x] 26. Create `useLowerThirdState` hook — read from store, provide `sendCommand` via socket with ack handling.
  - _Requirements: 5_

- [x] 27. Create `LowerThirdWidget` — `WidgetContainer` with overlay connection indicator, Active section, Library section, empty states, Add button.
  - _Requirements: 5_

- [x] 28. Create `LowerThirdRow` component — shared row with title/subtitle, primary button, swipe-to-reveal actions (left/right), used indicator border, active badge overlay, status overlay.
  - _Requirements: 5_

- [x] 29. Create swipe-to-reveal infrastructure — touch event handlers, `translateX` animation, single-row-open enforcement, icon+label-below button layout.
  - _Requirements: 5_

- [x] 30. Create `ActiveCountdown` component — circular countdown from `autoDismissAt`, local timer, "Dismissing" overlay on zero.
  - _Requirements: 5_

- [x] 31. Create `PaginationControls` component — Previous/Next buttons, current page reference display, disabled states.
  - _Requirements: 5_

- [x] 32. Create `PreviewDialog` component — modal showing item content/type/style, Cancel and Go Live buttons, disabled during transition lock. _(Built and unit-tested but never wired into `LowerThirdWidget`: Show activates immediately. Spec corrected in Phase 8 task 62.)_
  - _Requirements: 5_

- [x] 33. Create `AddLowerThirdDialog` — type dropdown, type-specific input fields (Title: title input; TitleSubtitle: title+subtitle inputs; Scripture: ScriptureReferenceInput), Cancel/Save actions.
  - _Requirements: 5_

- [x] 34. Create `EditLowerThirdDialog` — pre-populated from existing item, same fields as Add, preserves sort position on save.
  - _Requirements: 5, 9_

- [x] 35. Write unit tests for widget components — section rendering, button states, swipe actions, countdown, pagination, preview dialog, add/edit dialogs, empty states, connection indicator.
  - _Requirements: 5_

---

## Phase 5: Frontend — Overlay Page

- [x] 36. Create `/overlay/lower-thirds` route — register outside `ProtectedRoutes`, no layout wrapper, transparent background.
  - _Requirements: 1_

- [x] 37. Create `LowerThirdOverlay` component — Socket.io `/overlay` connection (no auth), `document.fonts.ready` gate, `postMessage` ready signal, heartbeat every 5s, disconnect timeout (configurable via env var, default 15s).
  - _Requirements: 1, 2_

- [x] 38. Create Aspect Ratio Jail CSS — `aspect-ratio: 16/9`, `container-type: size`, centered, `max-width: 100vw`, `max-height: 100vh`.
  - _Requirements: 2_

- [x] 39. Create `BlueRhombusStyle` component — rhombus shape, dark plate, text area with type-specific layouts (Title, TitleSubtitle, Scripture), all sizing in `cqw`/`cqh`.
  - _Requirements: 6_

- [x] 40. Implement entrance animation — rhombus `scaleY` from center, plate+text unfold right, phase reporting (`showing` → `visible`).
  - _Requirements: 6_

- [x] 41. Implement exit animation — rhombus slides right as traveling curtain, shrinks to center, phase reporting (`dismissing` → `hidden`).
  - _Requirements: 6_

- [x] 42. Implement push-up transition — `overflow: hidden` clipping, old text up/out + new text up/in, plate height transition, cross-type reference line behavior, phase reporting.
  - _Requirements: 6_

- [x] 43. Implement Force Clear — instant `display: none`, immediate `hidden` phase report.
  - _Requirements: 6_

- [x] 44. Implement scripture measurement — hidden container with matching CSS, 70%/80% width optimization, page break calculation (4-line max, no verse split, single-verse overflow), report via `OTS_LOWER_THIRD_PAGES`. Cancel in-progress measurement on new `show` command.
  - _Requirements: 7_

- [x] 45. Implement scripture page display and transitions — fixed reference line, verse content pagination, page-chunk slide-up animation, plate height adaptation.
  - _Requirements: 6, 7_

- [x] 46. Implement overlay reconnect logic — handle `skipEntrance`, restart animation on `showing` phase, complete dismiss on `dismissing` phase, report `hidden` immediately if backend phase is `dismissing`/`hidden`.
  - _Requirements: 8_

- [x] 47. Implement resolution telemetry — detect dimensions on init, report `OTS_LOWER_THIRD_RESOLUTION` with `isCorrect` flag.
  - _Requirements: 2_

- [x] 48. Implement overlay logging — batch log entries, send via `POST /api/overlay/logs`, fire-and-forget (no retry).
  - _Requirements: 8_

- [x] 49. Write unit tests for overlay components — phase reporting, measurement, disconnect timeout, Force Clear, reconnect behavior, resolution detection.
  - _Requirements: 1, 2, 6, 7, 8_

---

## Phase 6: Static Wrapper & Admin UI

- [x] 50. Create `packages/overlay/lower-thirds.html` — static wrapper with `data-overlay-url` config, iFrame lifecycle, postMessage handshake, heartbeat monitoring (10s timeout), retry loop.
  - _Requirements: 1_

- [x] 51. Extend Admin Templates Page — add "Lower Third Templates" section, type badge, create/edit modal with type-specific fields and auto-dismiss toggle.
  - _Requirements: 3_

- [x] 52. Write unit tests for admin template UI — lower-third section rendering, create/edit modal fields per type, auto-dismiss toggle behavior.
  - _Requirements: 3_

---

## Phase 7: Documentation & Integration Testing

- [x] 53. Update `docs/setup.md` — OBS browser source configuration (1920×1080, unchecked shutdown/refresh, `data-overlay-url` configuration), `OVERLAY_DISCONNECT_TIMEOUT_MS` env var.
  - _Requirements: 1, 2_

- [x] 54. Update steering doc — add `sto:`/`ots:` prefixes to §7, add `"overlay"` source to §6, add overlay namespace exception note to §7, add `cqw`/`cqh` note to §10, add overlay boundaries to §3.
  - _Requirements: 8_

- [x] 55. Write integration tests — full flow (add scripture → measure → activate → paginate → dismiss), auto-dismiss lifecycle, push-up transition, template resolution on manifest change, overlay reconnect with skipEntrance, Force Clear mid-animation.
  - _Requirements: 4, 7, 9_

- [x] 56. Write Playwright overlay integration tests — show/dismiss/push-up phase reporting, measurement accuracy, disconnect timeout, reconnect with skipEntrance, reconnect after timer fired, Force Clear instant hide, resolution telemetry.
  - _Requirements: 1, 6, 7, 8_

---

## Phase 8: Enhancement — Show Page (Jump-to-Page on Activate)

_Supersedes Risk 4 (requirements.md). Rationale: starting a long passage partway through required showing page 1 on air and tapping Next repeatedly. See design.md "Show Page"._

- [x] 57. Spec update — requirements (Req 4.14–4.15, 5.19–5.22, 8.5, glossary, Risk 4 superseded), design (service signature, command type, Show Page section, correctness property 10, test strategy), this phase.
  - _Requirements: 4, 5, 8_

- [x] 58. Shared + backend — add `startPage?: number` to the `activate` variant of `LowerThirdCommand`; `LowerThirdService.activate(itemId, skipAnimation, startPage)` with `_resolveStartPage` validation before any mutation; `LowerThirdModule` passes `startPage` through. Library copy never mutated.
  - _Requirements: 4.14, 4.15, 8.5_

- [x] 59. Backend tests — service unit tests (valid start page on fresh show and push-up, out-of-range / non-integer / unmeasured rejected with no state change, library copy stays on page 1, Prev/Next continue from start page, overlay payload carries the page), module passthrough test, socket integration test.
  - _Requirements: 4.14, 4.15_

- [x] 60. Frontend — `pageReference.ts` shared range label (also used by `PaginationControls`), `ShowPageButton` (`document-outline` icon, "Show page" label, popover of pages with ≥2.75rem entries), wire into `LowerThirdRow` (left of Show, double gap, multi-page scripture only) and `LowerThirdWidget` (`activate` with `startPage`), test IDs, CSS.
  - _Requirements: 5.19–5.22_

- [x] 61. Frontend tests — unit tests for `ShowPageButton`, `LowerThirdRow` visibility rules, `LowerThirdWidget` command; Playwright flow `lower-third-show-page.spec.ts`.
  - _Requirements: 5.19–5.22_

- [x] 62. Spec correction (drift fix, no code change) — Req 5.5, 5.13, 5.14, 9.1, the glossary, and design.md now state that **Show** activates immediately (the shipped, confirmed behavior) instead of opening a Preview Dialog. `PreviewDialog` is documented as an unused component.
  - _Requirements: 5, 9_

---

## Phase 9: Enhancement — Expanded View (Large Text View of the Active Scripture)

_Frontend only. Rationale: volunteers could not easily see which words were on screen while paginating; a text-only larger view with pagination, Force Clear, Close and Dismiss and close fixes that without duplicating the overlay renderer (Risk 7). See design.md "Expanded View"._

- [x] 63. Spec update — requirements (Req 5.23–5.27, glossary, Risk 7 note), design ("Expanded View" section, tree, property 11, test strategy), this phase.
  - _Requirements: 5_

- [x] 64. Frontend — `versesOnPage` helper in `pageReference.ts`; `ExpandedScriptureModal` (shared `Modal`, large; reference + current-page verses + `PaginationControls`; footer: Force Clear bottom-left, Close and Dismiss and close bottom-right); Expand button in the active scripture row (`chevron-expand-outline`, left of Dismiss, double gap); `LowerThirdWidget` `expandedItemId` state with auto-close; test IDs, CSS.
  - _Requirements: 5.23–5.27_

- [x] 65. Frontend unit tests — helper, modal (text, pagination states and lock, Force Clear, Close, Dismiss and close), row (button visibility), widget (auto-close on dismiss/force-clear/replacement, no reopen).
  - _Requirements: 5.23–5.27_

- [x] 66. Playwright flow `lower-third-expanded-view.spec.ts` — open, paginate sends commands, Dismiss and close, Force Clear, Close, auto-close on server state change, footer layout (Force Clear left and apart from the right group).
  - _Requirements: 5.23–5.27_

---

## Fix — Overlay Indicator Ignores Template Presence

- [x] 67. Remove the `inactive` overlay status: `deriveOverlayStatus` uses only `overlayConnected` / `overlayResolutionCorrect`. Spec Req 5.1 and design updated; unit and Playwright tests updated (healthy with no template items).
  - _Requirements: 5.1_

---

## Enhancement — Overlay Resolution Diagnostics

- [x] 68. Req 2.8: overlay re-reports size on viewport resize (debounced); backend stores `overlayResolution`, logs each change (warn when incorrect), clears on disconnect; dashboard banner shows the detected size. Unit + integration tests.
  - _Requirements: 2.5, 2.8_

---

## Fix — Add Menu Accessibility

- [x] 69. Req 5.10 revision: extract `AddLowerThirdMenu`; 2.75rem targets and 0.25rem gap; `:focus-visible` ring; close on Escape (focus back to Add) and outside tap; `aria-haspopup`/`aria-expanded`, `role="menu"`/`menuitem`, arrow-key navigation. Unit + Playwright tests (including measured target height at a scaled viewport).
  - _Requirements: 5.10_

---

## Phase 10: Enhancement — Verse Stepping (Extra Verses Outside the Planned Range)

_Rationale: when the pastor reads a verse just before or after the prepared passage, the volunteer should be able to put exactly that verse on screen in one tap from the Expanded View, without saving anything. See design.md "Verse Stepping". Also adds the Next-page Preview (David's Request 1)._

- [x] 70. Spec update — requirements (Req 4.16–4.27, 5.28–5.41, 6.17, 7.10, 8.5, glossary, Risks 9–11), design ("Verse Stepping" section, tree, correctness properties 12–16, test strategy and visual reference checklist), this phase. Also corrected the contrast table in `architecture.md` (five values were wrong; text on `color-success` fails AA Large).
  - _Requirements: 4, 5, 6, 7, 8_

- [x] 71. Shared — `StepTarget`, `ExtraVerse`, `VerseStepState`, `VerseStepDirection` types; `verseStep` on `LowerThirdState`; `step-verse` on `LowerThirdCommand`.
  - _Requirements: 4.16, 4.23, 8.5_

- [x] 72. Backend — `ScriptureNavigator` (neighbor lookup across chapters and books, verse 0, ends of the Bible) with unit tests including `it.each` boundary tables; confirm the `kjv` book-id order assumption against the real data and record the result in design Risk 10.
  - _Requirements: 4.18_

- [x] 73. Backend — `LowerThirdService`: cursor, `stepVerse`, `_resolveStep`, `_buildStepItem` (distinct id), pending measurement with `VERSE_STEP_MEASURE_TIMEOUT_MS`, `_commitStep`, `_cancelPendingStep` wired into force-clear / dismiss / auto-dismiss / hidden / activate / destroy, return path, `_computeVerseStep`, `_buildOverlayItem` for reconnect, page commands rejected while outside, transition lock includes pending step, INFO/WARN logging with `userId`; `LowerThirdModule` passthrough.
  - _Requirements: 4.16–4.27_

- [x] 74. Backend tests — service unit tests (`it.each` over the state model; stale-pending cancellation; timeout fallback; library copy untouched; reconnect payload), module test, socket integration test (step out, step back, rejected cases, overlay receives push-up with a one-verse item and a distinct id).
  - _Requirements: 4.16–4.27_

- [x] 75. Overlay — `pushUp()` applies the incoming item's `useWideWidth`; verify the width and height animations together and record the outcome in design; unit tests and a Playwright check (narrow → wide → narrow).
  - _Requirements: 6.17, 7.10_

- [x] 76. Frontend — `versesOnPageNumber` helper; `NextPagePreview`; `VerseStepRow`; `ExpandedControlStrip` (two columns, stacked below `EXPANDED_STRIP_STACK_BELOW_REM` via `useResizeObserver`/`remToPx`); `ExpandedScriptureModal` shows the Extra Verse and tag and disables page controls; widget Active row shows the on-air reference and tag; command wiring; test IDs, CSS (rem only, no inline styles), `data-state`, accessible names.
  - _Requirements: 5.28–5.41_

- [x] 77. Frontend unit tests — strip, rows (visibility per position, fixed positions, tags, disabled under lock, verse 0 label), preview (absent cases), modal (extra verse body, disabled page controls), widget Active row; narrow stacking.
  - _Requirements: 5.28–5.41_

- [x] 78. Playwright flow `lower-third-verse-step.spec.ts` — step out and back sends the right commands, rows at the ends only, fixed positions, tags on a chapter jump, outside-plan state from a server push, auto-close when the item changes, stacked layout at a portrait tablet viewport.
  - _Requirements: 5.28–5.41_

- [x] 80. Overlay measurement fix (Req 7.11) — replace the single abortable measurement with a serial queue so no `measure` request is ever dropped by a newer request, `show` or `push-up`; failures answer with a single-page result; teardown cancels cleanly. Replaces two tests that asserted the dropping with queue tests (order, survives show/push-up, failure fallback, no stall, duplicate replacement, teardown).
  - _Requirements: 7.11_

- [x] 81. Fix push-up overshoot/jump when the plate width changes (Req 6.17): apply the incoming width BEFORE measuring the outgoing text's travel distance. Real-browser Playwright test `overlay-push-up-animation.spec.ts` (shared `support/routes/overlay.ts` and verse fixtures) samples every frame of narrow-to-wide, wide-to-narrow and a same-width control; verified it fails with the old order. Documented the existing push-up speed behavior in design.md.
  - _Requirements: 6.17_

- [x] 82. Simplify Verse Stepping: stop re-measuring Extra Verses (Req 4.22, 7.10 withdrawn, Risk 11, per David). A step is one synchronous change using the planned item's plate width: removed the measurement round trip, the pending-step lock, `VERSE_STEP_MEASURE_TIMEOUT_MS` and the cancel-pending paths from `LowerThirdService`; rewrote the affected unit and integration tests. A width animation for push-ups that was tried for this was discarded (not needed once stepping never changes the plate width).
  - _Requirements: 4.22, 7.10_

- [x] 83. Show page popover: each page's range line goes on with the start of its first verse, "Genesis 1:1-2: In the beginning…" (David), cut with an ellipsis; entry height and popover width unchanged (a third line was tried first and crowded the entries) (Req 5.21). Unit test, and a Playwright check that the entry and popover sizes match the no-verse layout, the ellipsis, and that descenders are not clipped.
  - _Requirements: 5.21_

- [ ] 79. Manual verification with David using the design reference checklist (Esther 8:9, John 11:35, chapter and book boundaries, Psalm titles, thumb test against Dismiss and close, two tablets); record findings and any tuning (strip widths, stack threshold) in design.md.
  - _Requirements: 4, 5, 6_
