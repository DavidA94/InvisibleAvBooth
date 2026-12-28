# Design Document — Lower Thirds

## Overview

This document extends the existing system design with a lower-third overlay capability. It covers the architecture, interfaces, data models, animation state machine, component specifications, and socket communication required to display animated lower-third graphics on a livestream via OBS.

This is an extension document — it references and builds on the original design docs at `.kiro/specs/livestream-control-system/design.md` and `.kiro/specs/multi-platform-streaming/design.md`. Patterns, conventions, and components defined there remain authoritative unless explicitly superseded here.

### What This Release Adds

- Static HTML overlay wrapper (`packages/overlay/lower-thirds.html`) for OBS `file://` loading
- Overlay React page (`/overlay/lower-thirds`) with Aspect Ratio Jail and animation engine
- Unauthenticated `/overlay` Socket.io namespace for display commands
- `LowerThirdService` — backend state management, auto-dismiss timers, transition locks
- `LowerThirdModule` — Socket.io gateway module for dashboard ↔ backend communication
- Overlay namespace handler — backend ↔ overlay communication
- Lower-third widget with swipe-to-reveal action pattern
- Extension of `metadata_templates` table for lower-third templates
- `POST /api/overlay/logs` — unauthenticated, rate-limited logging endpoint for the overlay
- Blue Rhombus animation style (entrance, exit, push-up, force-clear)
- Scripture pagination protocol (measure-on-add, cached page breaks, 10s timeout fallback)

### Breaking Changes

- **`metadata_templates` table**: `category` CHECK constraint expanded from `('title', 'description')` to `('title', 'description', 'lower_third')`. Two new nullable columns added: `lowerThirdType TEXT` and `autoDismissMs INTEGER`.
- **`MetadataTemplateDao`**: `TemplateCategory` type expanded. New methods for lower-third queries.
- **Admin Templates Page**: Third section added for lower-third templates.

### Steering Document Updates Required

This spec introduces patterns not yet documented in the steering doc. The following updates are required during implementation:

- **§3 (Interfaces & Boundaries)**: Add `file://` and `/overlay` namespace boundaries
- **§6 (Logging)**: Add `"overlay"` as a third `source` value
- **§7 (Event Naming)**: Add `sto:` and `ots:` prefix rows; add overlay namespace exception note
- **§10 (Responsive Sizing)**: Clarify rem applies to dashboard; overlay uses `cqw`/`cqh`

---

## Architecture

### Extended Topology

```mermaid
graph TD
  subgraph OBS [OBS Studio]
    BrowserSource[Browser Source — file://overlay/lower-thirds.html]
    StaticWrapper[Static Wrapper — manages iFrame lifecycle]
    OverlayPage[Overlay Page — /overlay/lower-thirds]
    StaticWrapper --> OverlayPage
  end

  subgraph Frontend [packages/frontend]
    LowerThirdWidget[Lower Third Widget — new]
    AdminTemplates[Admin Templates Page — modified]
    OverlayRoute["/overlay/lower-thirds route — new, outside ProtectedRoutes"]
  end

  subgraph Backend [packages/backend]
    LowerThirdService[LowerThirdService — new]
    LowerThirdModule[LowerThirdModule — new socket module]
    OverlayNamespace["/overlay namespace — new, unauthenticated"]
    SessionManifestService[SessionManifestService — existing]
    MetadataTemplateDao[MetadataTemplateDao — modified]
    EventBus[EventBus]
    OverlayLogRoute[POST /api/overlay/logs — new, unauthenticated, rate-limited]
  end

  subgraph Storage
    AppDB[(SQLite app.db)]
    TemplatesTable[(metadata_templates — modified)]
    KJV[(kjv table — existing)]
  end

  BrowserSource -->|file://| StaticWrapper
  StaticWrapper -->|iFrame + postMessage| OverlayRoute
  OverlayPage -->|Socket.io /overlay| OverlayNamespace
  OverlayPage -->|POST /api/overlay/logs| OverlayLogRoute

  LowerThirdWidget -->|Socket.io default ns| LowerThirdModule
  LowerThirdModule --> LowerThirdService
  OverlayNamespace --> LowerThirdService

  LowerThirdService --> MetadataTemplateDao
  LowerThirdService --> KJV
  MetadataTemplateDao --> TemplatesTable

  EventBus -->|bus:session:manifest:updated| LowerThirdService
  EventBus -->|bus:lower-third:state:changed| LowerThirdModule
  LowerThirdService -->|bus:lower-third:state:changed| EventBus
```

### Key Architectural Decisions

**Two-layer overlay (static wrapper + iFrame)**: The static HTML file is loaded via `file://` in OBS, making it immune to frontend/backend availability at OBS startup time. The iFrame loads the React page only when the frontend signals readiness via postMessage. This eliminates the need to refresh the OBS browser source after system startup.

**Unauthenticated `/overlay` namespace**: The overlay page runs in OBS with no user interaction — there's no way to log in. The `/overlay` namespace accepts connections without JWT but only emits display commands and accepts phase reports. No control commands are accepted on this namespace. The namespace enforces single-client: new connections forcibly disconnect the previous client.

**No Staged section, no confirmation step**: Rather than a persistent "Staged" queue, the library offers **Show** (animated) and swipe **Go Live** (`skipAnimation`), and both activate immediately. This keeps the widget to two sections instead of three and removes the confusion of "what does staged mean?" _(Revised: the original design put a Preview Dialog between Show and activation. The shipped behavior activates directly and that was confirmed as intended; the `PreviewDialog` component is built and tested but unused. Mistaken activations are recovered with Dismiss / Force Clear. The original reasoning for dropping the dialog was not recorded.)_

**Swipe-to-reveal actions**: Each row shows one primary button. Secondary actions are revealed by swiping (or by keyboard focus, session-manager design D6). This reduces visual clutter while maintaining discoverability. The pattern is consistent across all rows.

**Force Clear bypasses everything**: The emergency clear action skips animation, ignores transition locks, and immediately hides the overlay. This is the "wrong content on screen" panic button.

**Backend owns all state**: The overlay is a pure renderer. The dashboard is a pure controller. The backend is the single source of truth.

**5-second fallback timeout**: If the overlay doesn't report phase completion, the backend advances state and notifies the dashboard. This prevents permanent lock-up from a crashed overlay.

---

## Backend Services

### LowerThirdService (New)

```typescript
interface LowerThirdService {
  // Library management
  getLibrary(): LowerThirdItem[];
  addToLibrary(input: AddLowerThirdInput): Result<LowerThirdItem, string>;
  removeFromLibrary(itemId: string): Result<void, string>;
  editLibraryItem(itemId: string, patch: EditLowerThirdInput): Result<LowerThirdItem, string>;

  // Activation (directly from library)
  // startPage (1-based, optional): activate on that page instead of page 1. Validated before any
  // state change; the library copy is never mutated (see "Show page" decisions below).
  activate(itemId: string, skipAnimation?: boolean, startPage?: number): Result<void, string>;
  dismissActive(): Result<void, string>;
  forceClear(): void; // always succeeds, bypasses lock

  // Pagination (scripture)
  pageNext(): Result<void, string>;
  pagePrevious(): Result<void, string>;

  // Phase tracking (called by overlay namespace handler)
  reportPhase(phase: AnimationPhase): void;
  reportPages(itemId: string, pages: PageBreakdown): void;

  // Overlay connection
  setOverlayConnected(connected: boolean): void;
  getPendingMeasurements(): LowerThirdItem[];
  handleResolutionReport(data: ResolutionReport): void;

  // State
  getFullState(): LowerThirdState;
  isTransitionLocked(): boolean;

  destroy(): void;
}
```

**Constructor dependencies**: `MetadataTemplateDao`, `Database` (for KJV queries), `SessionManifestService`.

**EventBus subscriptions**: `BUS_SESSION_MANIFEST_UPDATED` — recomputes template-derived library items.

**EventBus emissions**: `BUS_LOWER_THIRD_STATE_CHANGED` — emitted on any state change.

### Animation State Machine

```
                ┌────────────────────────────────────┐
                │                                    │
                ▼                                    │
  ┌────────┐  show   ┌─────────┐  overlay   ┌─────────┐
  │ hidden │────────▶│ showing │──reports──▶│ visible │
  └────────┘         └─────────┘            └─────────┘
       ▲                                        │
       │                                        │ dismiss / auto-dismiss
       │              ┌───────────┐             │
       └──────────────│ dismissing│◀────────────┘
          overlay     └───────────┘
          reports

  Force Clear: ANY state ──────────────────────▶ hidden (instant)
```

**Transition lock**: Locked when phase is `showing` or `dismissing`. Unlocked when `visible` or `hidden`. Force Clear bypasses the lock.

**Push-up**: `visible` → `showing` directly (no `dismissing` step). Overlay handles internally.

**5-second fallback**: If overlay doesn't report within 5s, backend advances phase and emits warning notification.

### Core Types

```typescript
type LowerThirdType = "Title" | "TitleSubtitle" | "Scripture";
type AnimationPhase = "hidden" | "showing" | "visible" | "dismissing";
type LowerThirdStyle = "blue_rhombus";

interface LowerThirdItem {
  id: string;
  type: LowerThirdType;
  style: LowerThirdStyle;
  content: TitleContent | TitleSubtitleContent | ScriptureContent;
  autoDismissMs: number | null;
  source: "template" | "volunteer";
  templateId: string | null;
  templateName: string | null;
  used: boolean;
  createdAt: string;
  pages: PageBreakdown | null;
}

interface TitleContent {
  title: string;
}
interface TitleSubtitleContent {
  title: string;
  subtitle: string;
}
interface ScriptureContent {
  reference: ScriptureReference;
  formattedReference: string;
  verses: VerseData[]; // always populated after successful add (Req 3.10 ensures KJV data exists)
}
interface VerseData {
  verseNumber: number;
  text: string;
}

interface PageBreakdown {
  totalPages: number;
  currentPage: number;
  pages: PageInfo[];
}
interface PageInfo {
  pageNumber: number;
  startVerse: number;
  endVerse: number;
}

interface LowerThirdState {
  active: LowerThirdItem | null;
  library: LowerThirdItem[];
  phase: AnimationPhase;
  autoDismissAt: string | null;
  overlayConnected: boolean;
  overlayResolutionCorrect: boolean;
  transitionLocked: boolean;
}

interface AddLowerThirdInput {
  type: LowerThirdType;
  content: TitleContent | TitleSubtitleContent | { reference: ScriptureReference };
  autoDismissMs?: number;
}

interface EditLowerThirdInput {
  content?: TitleContent | TitleSubtitleContent | { reference: ScriptureReference };
  autoDismissMs?: number;
}
```

---

## Database Schema

### Modified Table: `metadata_templates`

```sql
CREATE TABLE IF NOT EXISTS metadata_templates (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('title', 'description', 'lower_third')),
  formatString TEXT NOT NULL,
  roleMinimum TEXT NOT NULL CHECK(roleMinimum IN ('ADMIN', 'AvPowerUser', 'AvVolunteer')),
  lowerThirdType TEXT CHECK(lowerThirdType IN ('Title', 'TitleSubtitle', 'Scripture')),
  autoDismissMs INTEGER,
  createdAt TEXT NOT NULL
);
```

**Migration strategy**: SQLite cannot alter CHECK constraints. The migration in `applySchema()` SHALL:

1. Check if `lowerThirdType` column exists (via `PRAGMA table_info(metadata_templates)`)
2. If not: create a temp table with the new schema, copy all data, drop the original, rename temp to original
3. This runs once on first startup after upgrade; subsequent startups hit `IF NOT EXISTS` and skip

**Canonical JSON**: Lower-third `formatString` values are stored with keys sorted alphabetically. The DAO normalizes on write: `JSON.stringify(obj, Object.keys(obj).sort())`. This only applies to flat objects (which all lower-third format strings are).

---

## Event Constants

```typescript
// Backend-only EventBus
export const BUS_LOWER_THIRD_STATE_CHANGED = "bus:lower-third:state:changed" as const;

// Client → Server (dashboard → backend)
export const CTS_LOWER_THIRD_COMMAND = "cts:lower-third:command" as const;

// Server → Client (backend → dashboard)
export const STC_LOWER_THIRD_STATE = "stc:lower-third:state" as const;

// Controller → Overlay (backend → overlay, /overlay namespace)
export const STO_LOWER_THIRD_SHOW = "sto:lower-third:show" as const;
export const STO_LOWER_THIRD_DISMISS = "sto:lower-third:dismiss" as const;
export const STO_LOWER_THIRD_PUSH_UP = "sto:lower-third:push-up" as const;
export const STO_LOWER_THIRD_PAGE = "sto:lower-third:page" as const;
export const STO_LOWER_THIRD_STATE = "sto:lower-third:state" as const;
export const STO_LOWER_THIRD_MEASURE = "sto:lower-third:measure" as const;
export const STO_LOWER_THIRD_FORCE_CLEAR = "sto:lower-third:force-clear" as const;

// Overlay → Controller (overlay → backend, /overlay namespace)
export const OTS_LOWER_THIRD_PHASE = "ots:lower-third:phase" as const;
export const OTS_LOWER_THIRD_RESOLUTION = "ots:lower-third:resolution" as const;
export const OTS_LOWER_THIRD_PAGES = "ots:lower-third:pages" as const;
```

---

## Socket.io Gateway

### LowerThirdModule (Default Namespace)

Implements `SocketModule`. Handles dashboard commands and broadcasts state.

```typescript
type LowerThirdCommand =
  | { type: "activate"; itemId: string; skipAnimation?: boolean; startPage?: number }
  | { type: "dismiss-active" }
  | { type: "force-clear" }
  | { type: "add-to-library"; input: AddLowerThirdInput }
  | { type: "remove-from-library"; itemId: string }
  | { type: "edit-library-item"; itemId: string; patch: EditLowerThirdInput }
  | { type: "page-next" }
  | { type: "page-previous" };
```

Command acknowledgments use the existing `CommandResult` type: `{ success: true } | { success: false; error: string }`.

### Overlay Namespace (`/overlay`)

Registered as a standalone function (not a `SocketModule`) because it is unauthenticated and cannot satisfy the `AuthenticatedSocket` interface. This is a justified divergence from the standard pattern — documented in the steering doc update notes above.

**Single-client enforcement**: On new connection, forcibly disconnect any existing overlay client. Log a warning if this occurs.

```typescript
export function registerOverlayNamespace(io: Server, service: LowerThirdService): void {
  const overlay = io.of("/overlay");
  let currentSocket: Socket | null = null;

  overlay.on("connection", (socket) => {
    if (currentSocket) {
      currentSocket.disconnect(true);
      logger.warn("Previous overlay client forcibly disconnected");
    }
    currentSocket = socket;
    service.setOverlayConnected(true);

    // Initial state with skipEntrance flag
    const state = service.getFullState();
    socket.emit(STO_LOWER_THIRD_STATE, { ...state, skipEntrance: state.phase === "visible" });

    // Pending measurements
    service.getPendingMeasurements().forEach((item) => {
      socket.emit(STO_LOWER_THIRD_MEASURE, { itemId: item.id, verses: item.content.verses });
    });

    socket.on(OTS_LOWER_THIRD_PHASE, (phase) => service.reportPhase(phase));
    socket.on(OTS_LOWER_THIRD_RESOLUTION, (data) => service.handleResolutionReport(data));
    socket.on(OTS_LOWER_THIRD_PAGES, (data) => service.reportPages(data.itemId, data.pages));

    socket.on("disconnect", () => {
      currentSocket = null;
      service.setOverlayConnected(false);
    });
  });
}
```

---

## REST Routes

### Overlay Log Route

Mounted at `/api/overlay/logs` **without** authentication middleware. Rate-limited to 10 requests/minute per IP, max 10 entries per batch, max 1KB per entry.

```typescript
export function createOverlayLogRouter(): Router {
  const router = Router();
  router.post("/", rateLimiter, (req, res) => {
    const entries = req.body as LogEntry[];
    if (!Array.isArray(entries) || entries.length > 10) {
      res.status(400).json({ error: "Invalid payload" });
      return;
    }
    const oversized = entries.filter((e) => JSON.stringify(e).length > 1024);
    if (oversized.length > 0) {
      logger.warn("Overlay log entries rejected: exceeds 1KB limit", {
        source: "backend",
        context: { count: oversized.length, ip: req.ip, userAgent: req.headers["user-agent"] },
      });
      res.status(413).json({ error: `${oversized.length} entry/entries exceed 1KB limit` });
      return;
    }
    for (const entry of entries) {
      logger[entry.level ?? "info"](entry.message, { source: "overlay", ...(entry.context ? { context: entry.context } : {}) });
    }
    res.status(204).send();
  });
  return router;
}
```

---

## Frontend — Dashboard

### Zustand Slice

```typescript
interface LowerThirdSlice {
  lowerThirdState: LowerThirdState;
  setLowerThirdState: (state: LowerThirdState) => void;
}
```

### Widget: `LowerThirdWidget`

```
WidgetContainer (title: "Lower Thirds", connections: [{ label: "Overlay", status }])
├── ActiveSection
│   ├── ActiveRow (dismiss button visible, swipe-left for Force Clear)
│   │   ├── CountdownIndicator (if auto-dismiss)
│   │   └── StatusOverlay ("Dismissing...", blocks interaction)
│   └── PaginationRow (if paginated scripture)
│   └── [Expand button — active scripture only, left of Dismiss] → ExpandedScriptureModal
│       └── body: verses (or the Extra Verse) + ExpandedControlStrip (page controls, NextPagePreview, 2 × VerseStepRow)
├── LibrarySection
│   ├── TemplateItems (sorted by name)
│   │   └── Row ([Show page — multi-page scripture only] + Show button visible, swipe-left for Go Live, swipe-right for Go Live)
│   └── VolunteerItems (sorted by creation time)
│       └── Row ([Show page — multi-page scripture only] + Show button visible, swipe-left for Edit/Delete, swipe-right for Go Live)
├── EmptyStates ("Nothing active", "No items available")
├── AddButton (dropdown → type → input dialog)
└── (PreviewDialog component exists but is not rendered — Show activates immediately; see Req 5.13)
```

### Show Page (Jump-to-Page on Activate)

_Added after the initial release. Supersedes Risk 4 in requirements.md (Req 4.14–4.15, 5.19–5.22)._

**Why:** starting a long passage partway through required showing page 1 on air and tapping Next repeatedly. See Risk 4.

**Wire protocol: one optional field, no new events.** `activate` gains `startPage?: number`. Alternatives considered:

| Option                                            | Verdict                                                                                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Optional `startPage` on `activate`                | **Chosen.** One atomic command, so the transition lock, push-up detection, auto-dismiss start, and phase tracking all run exactly once through the existing path. |
| New `activate-at-page` command                    | Rejected. Duplicates the whole activate path (fresh vs. push-up, `skipAnimation`, timers) and the two copies drift.                                               |
| Frontend sends `activate` then N × `page-next`    | Rejected. Page 1 appears on air first, and each `page-next` waits on a transition lock (~one animation per page). Not atomic.                                     |
| Frontend sends `activate` then a new `go-to-page` | Rejected for the same reason: page 1 is on air in between.                                                                                                        |

**No overlay change.** `sto:lower-third:show` and `sto:lower-third:push-up` already send the whole item. The overlay builds content and measures plate height from `item.pages.currentPage`, so an item activated with `currentPage = 3` renders page 3 on entrance, and also on reconnect (`state` carries the active item). The overlay's `page` event stays for in-place Prev/Next.

**Backend rules** (`LowerThirdService.activate`):

- Validation runs first (`_resolveStartPage`). `startPage` must be an integer in `1..totalPages`, and the item must already have a page breakdown. On failure, return an error and do nothing else: the thing on air is never disturbed by a bad request.
- Only the active copy gets `currentPage = startPage`. The library item keeps `currentPage: 1`, so plain **Show** and **Go Live** always start at page 1.
- `startPage` is orthogonal to `skipAnimation`; both may be set (`Go Live` itself does not expose a page picker).
- An omitted `startPage` yields identical behavior to before this change.

**Frontend: `ShowPageButton`** (`components/lower-thirds/ShowPageButton.tsx`), rendered by `LowerThirdRow` only for non-active library rows with `item.pages.totalPages > 1`:

- Button: `documentOutline` Ionicon + "Show page" label, `lt-action-btn` sizing, placed left of **Show** with `margin-right` equal to the row gap, giving a double gap (1rem) between the two buttons. Disabled under transition lock.
- Popover: `IonPopover` (same family as `GainPopover` / `ObsMetadataPreview`), rendered only while open so closing leaves no stale overlay. One full-width button per page, `min-height: 2.75rem` (primary-action touch-target size, steering §10) so a thumb on a tablet in a dim booth hits it first time. Entry text: "Page N" plus the range label shared with `PaginationControls` (`pageReference.ts`), so the same wording appears in both places. List scrolls (`max-height`) rather than shrinking entries. The range line goes on with the start of that page's first verse — "Genesis 1:1-2: In the beginning…" (`versesInPage(item, page)[0]`, the same page filter as the Next-page Preview and the overlay) — cut with `white-space: nowrap` + `text-overflow: ellipsis` inside the 16rem popover, which is NOT widened for it. It shares the range's line on purpose: a separate third line crowded the entries. Both lines of an entry use `line-height: 1.25` (the inherited button line height equals the font size, which pressed the lines together and made `overflow: hidden` clip descenders such as the "g" of Genesis); the entry still fits its 2.75rem minimum height, so the popover does not grow. A page with no verse text shows just its range.
- Selecting a page closes the popover and calls `onActivatePage(itemId, page)`; `LowerThirdWidget` maps that to `{ type: "activate", itemId, startPage: page }`.
- **Show** itself is untouched.

**Failure behavior:** a rejected `startPage` (e.g., re-measurement changed the page count between render and tap) returns the normal `CommandResult` error. The popover has already closed and nothing is on air differently. This is the same visible outcome as a rejected **Show** under a transition lock today.

### Expanded View (Large Text View of the Active Scripture)

_Added after the initial release. Requirements 5.23–5.27. Frontend only: no new socket events, commands, or backend changes. (Verse Stepping, below, later added a control strip and one command to this modal; the original text-only decision stands.)_

**Why:** the active row only shows the reference and a page range, so volunteers could not see which words were on screen when paginating. The dashboard has no copy of the rendered graphic, and building one would mean duplicating the overlay's CSS and animation engine (Risk 7). The decision, confirmed with David, is **text only**: the verses of the current page at a readable size, with the same pagination controls.

**Components** (`components/lower-thirds/`):

- `ExpandedScriptureModal.tsx` — wraps the shared `Modal` (large). Header: reference. Body: verses on the current page (`versesOnPage` in `pageReference.ts`, using the same start/end verse filter the overlay applies, so the text matches what viewers see), then `PaginationControls` when `totalPages > 1`. Footer: Force Clear at bottom-left; Close and Dismiss and close at bottom-right.
- The Expand button lives in `LowerThirdRow` (active section, scripture only), left of Dismiss with the same double gap as Show page.
- `LowerThirdWidget` owns one piece of state: `expandedItemId`. The modal is open only while `active?.id === expandedItemId`, and an effect clears `expandedItemId` once the active item changes. That one rule covers every close-for-any-reason case in Req 5.27, including actions from another tablet, and prevents re-activation of the same item from reopening a stale modal.

**Commands reused, unchanged:** `page-next`, `page-previous`, `dismiss-active`, `force-clear`. The modal renders from the same `lowerThirdState` as the widget, so it follows the live page for free.

**Decisions and alternatives:**

| Decision                                                         | Reason                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text only, not a rendered graphic or live video                  | Cheapest way to answer "what words are on screen". A faithful render would duplicate overlay CSS/animation (Risk 7).                                                                                     |
| Scripture only                                                   | Title items have nothing to paginate; their text already fits in the row.                                                                                                                                |
| Force Clear: no confirmation, far bottom-left, red               | Matches the swipe-revealed version's one-tap behavior; the layout is the only guard. Confirmation was offered and declined.                                                                              |
| Disable Dismiss and close and Prev/Next during a transition lock | Matches the widget. Closing the modal while the backend rejects the dismiss would look like success while the verse stays on air. The lock feedback itself ("Dismissing" overlay) remains in the widget. |
| Close on item change rather than "follow the active item"        | Simpler, and a modal that silently switches to different verses is a hazard live.                                                                                                                        |
| No auto-dismiss countdown in the modal                           | Not requested; the widget still shows it. Add if volunteers lose verses mid-pagination.                                                                                                                  |

### Verse Stepping (Extra Verses Outside the Planned Range)

_Added after the initial release. Requirements 4.16–4.27, 5.28–5.41, 6.17, 7.10, 8.5; Risks 9–11._

**Why:** a pastor sometimes decides to read the verse just before, or a few after, the passage the volunteer prepared. Today the only way up is to add a new library item and show it, which is slow and puts the volunteer in the library mid-service. The volunteer needs "one verse back" and "one verse on" next to the page controls, without leaving the Expanded View and without saving anything.

**The key idea:** an Extra Verse is not a new library item. It is a one-verse Scripture item synthesized on the fly, pushed to the overlay with the existing push-up, and tracked as a cursor on the active copy. The library, sessions and the item's id are untouched.

#### State model

The cursor is `null` (on the planned pages) or `{ side: "before" | "after", steps: n ≥ 1, verse }`.

| Position                         | `previous` (top row)                           | `next` (bottom row)                             |
| -------------------------------- | ---------------------------------------------- | ----------------------------------------------- |
| Planned, first page (multi-page) | verse before range → cursor `before`, 1        | — (use page controls)                           |
| Planned, last page (multi-page)  | — (use page controls)                          | verse after range → cursor `after`, 1           |
| Planned, single page             | verse before range                             | verse after range                               |
| Planned, middle page             | —                                              | —                                               |
| `before`, steps = 1              | one more verse back (steps 2)                  | **return** to first planned page, cursor `null` |
| `before`, steps > 1              | one more verse back (steps + 1)                | forward one verse (steps − 1)                   |
| `after`, steps = 1               | **return** to last planned page, cursor `null` | one more verse on (steps 2)                     |
| `after`, steps > 1               | back one verse (steps − 1)                     | one more verse on (steps + 1)                   |

A step is also unavailable (cell shows "—") at Genesis 1:1 (nothing before) and Revelation 22:21 (nothing after).

Why a cursor and not a list of past verses: back always means "the verse next to this one" or "the planned page", so nothing but the side and count is needed. David's simpler fallback (once outside the plan, one verse at a time) was considered; it turned out to cost the same, so the full chain was kept.

#### Shared types (`packages/shared/src/types/lowerThirds.ts`)

```ts
export type VerseStepDirection = "previous" | "next";

/** What one tap on a Verse Step Row will put on screen. Computed by the backend; the frontend never queries the Bible. */
export interface StepTarget {
  kind: "verse" | "return";
  /** A single verse, or for "return" the planned page's range (verse..verseEnd). Labelled with the shared `formatStepReference`, which prints a lone verse 0 as "Psalms 3 (title)". */
  reference: ScriptureReference;
  /** Verse 0 (a Psalm title) needs its own label because the shared formatter prints chapter only for it. */
  isTitleVerse: boolean;
  /** First words of the verse (or of the planned page), capped so the payload stays small. The frontend cuts it with CSS. */
  hintText: string;
  /** Different chapter than what is on screen now → "New chapter" tag. */
  crossesChapter: boolean;
  /** Different book than what is on screen now → "New book" tag (implies crossesChapter). */
  crossesBook: boolean;
}

export interface ExtraVerse {
  side: "before" | "after";
  steps: number;
  reference: ScriptureReference;
  formattedReference: string;
  verse: VerseData;
}

export interface VerseStepState {
  outside: ExtraVerse | null;
  previous: StepTarget | null;
  next: StepTarget | null;
}
// LowerThirdState gains:  verseStep: VerseStepState | null;
// LowerThirdCommand gains: { type: "step-verse"; direction: VerseStepDirection }
```

#### Backend

- **`ScriptureNavigator`** (new, `services/scriptureNavigator.ts`, class with the database injected) is the single place that knows Bible order. `getVerseBefore(location)` / `getVerseAfter(location)` return one verse row or null. One query each, using SQLite row-value comparison: `WHERE (BOOKID, CHAPTERNO, VERSENO) < (?, ?, ?) ORDER BY BOOKID DESC, CHAPTERNO DESC, VERSENO DESC LIMIT 1` (and `>` with `ASC` for after). Assumes book ids are canonical order (Risk 10, verified against the shipped data). Kept out of `LowerThirdService` (already ~720 lines) and behind a small interface so a second translation can replace it.
- **`LowerThirdService`** gains `stepVerse(direction): Result<void, string>`, decomposed per the testing steering doc:
  - `_resolveStep(direction)` → `{ kind: "verse", location } | { kind: "return", page } | error`. Pure of side effects; all validation (Req 4.19) lives here so it runs before anything changes.
  - `_stepOutTo(cursor)`: records the cursor, builds the overlay item and pushes it (`phase = "showing"`, fallback timer, `sto:lower-third:push-up`), then emits state. Nothing is measured and nothing is waited on, so there is no pending state to hold or cancel. The normal transition lock (phase `showing` until the overlay reports `visible`) covers the animation.
  - Return to the planned range: set cursor `null`, set `currentPage`, push-up the planned active copy (its pages were measured when the item was added).
  - `_computeVerseStep()`: fills `outside`, `previous`, `next` (Req 4.23). Called after activate, page change, and step, not on every emit, so state emission stays cheap.
  - `_buildOverlayItem()`: the item on air. When `outside` is set it is the synthesized one-verse item (id `${active.id}:step:<side><n>`, never `active.id`; the planned item's `useWideWidth`; one page for just that verse); otherwise the active copy. Used both for the push-up and for the `state` event a reconnecting overlay receives (Req 4.25).
- **`LowerThirdModule`**: handles `step-verse`, acknowledging after validation (the animation is not waited for; the same contract as `page-next`).
- `pageNext` / `pagePrevious` return "Return to the planned verses first" while `outside` is set.
- No new overlay events. `push-up` and `state` carry everything.

#### Overlay

Verse Stepping needs no overlay change: an Extra Verse takes the planned item's width, so a step never changes the plate width. `pushUp()` does now apply the incoming item's `useWideWidth` (Req 6.17), as `show` / `showImmediate` already do. That was an existing gap for a library item of one measured width pushed over an item of another, found while building stepping and kept as a fix for that case. **Decision (implemented):** the width snaps at the start of the push. It is not animated, because animating width and height together makes the text rewrap every frame. **Order matters:** the width is applied BEFORE the old text's travel distance is measured. The first implementation measured first; the old text then rewrapped at the new width and the slide missed its target by 63-69 px (overshoot narrow to wide, stop short and jump wide to narrow), caught in use and reproduced in a real browser. `playwright/e2e/overlay-push-up-animation.spec.ts` guards it (it fails with the old order).

**Push-up speed (existing behavior, not changed by Verse Stepping).** `animatePush` sets the height duration to `|new height - old height| / PUSH_HEIGHT_SPEED` (120 px/s), and when the height changes the text slide uses that same duration; only when the height is unchanged does the slide run at a fixed `distance / PUSH_TEXT_SPEED` (240 px/s). So the speed of the text varies with the height difference: measured in a real browser at 1920x1080, a slide from "Jesus wept" to Esther 8:9 takes 4.3 s at 39 px/s, while a same-height swap takes 1.2 s at 241 px/s and a large height change in a short slide can look abrupt. Page turns and Title swaps rarely differ much in height, so this was seldom visible; stepping between verses of very different lengths makes it obvious. A constant-speed alternative (slide at a fixed speed and let the plate height follow in the same time) is possible but changes the feel of every push-up, so it is left to a decision.

#### Frontend

New components in `components/lower-thirds/`, each one file, each small:

- `ExpandedControlStrip.tsx`: lays out the two columns and owns the stacked/side-by-side decision via `useResizeObserver` + `remToPx` (threshold `EXPANDED_STRIP_STACK_BELOW_REM`, starting at 36rem, tuned on a real tablet). Passes the sub-parts below.
- `NextPagePreview.tsx`: one muted line, CSS ellipsis. Needs a helper `versesOnPageNumber(item, page)` in `pageReference.ts` (generalizing `versesOnPage`).
- `VerseStepRow.tsx`: arrow, reference (never truncated), `New chapter` / `New book` tag, text hint (ellipsis). `data-state="available" | "disabled"`, `data-testid` from `constants/testIds.ts`, accessible name per Req 5.40. Whole row is the button (min 2.75rem).
- `ExpandedScriptureModal` renders `outside` (reference, verse, **Outside planned verses** tag) instead of `versesOnPage` when set, and passes `disabled` to the page controls.
- The widget Active row shows the on-air reference and the same tag (Req 5.36). Formatting of a target's label: shared formatter, plus a small helper for verse 0 (`Psalm 3 title`).

Widths: left column `flex: 0 0 30%`, right column `flex: 0 0 45%`, space between; a 1px divider (`color-border`). Stacked: columns become rows, the vertical divider a horizontal one. Everything in rem, classes in `LowerThirdWidget.css`, no inline styles.

```
Side by side                                            Stacked
┌────────────────┬─────────────────────────┐            ┌─────────────────────────┐
│ ◀ John 3:14-15 ▶│ ◀ John 3:13: For God…   │            │ ◀ John 3:14-15 ▶        │
│ John 3:16: And… │ ▶ John 3:16: And as…    │            │ John 3:16: And…         │
└────────────────┴─────────────────────────┘            ├─────────────────────────┤
                                                         │ ◀ John 3:13: For God…   │
                                                         │ ▶ John 3:16: And as…    │
                                                         └─────────────────────────┘
```

#### Decisions and alternatives

| Decision                                                              | Reason                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extra Verse is ephemeral on the active copy, not a library item       | Nothing to clean up, no second path onto the screen, Expanded View/lock/`used` keep working. Cost: not re-playable (Risk 9).                                                                                                                                                                                                                                    |
| Push-up for both stepping out and returning                           | Existing, tested animation; reference line and verse scroll together so no frame shows a mismatched pair (correctness property 12). Rejected: a custom reference crossfade (new animation code, mismatch risk).                                                                                                                                                 |
| Cursor (`side`, `steps`) not a history list                           | Back is always "neighbor verse" or "the planned page"; nothing else needs remembering.                                                                                                                                                                                                                                                                          |
| Fixed top/bottom row positions, empty row keeps its space             | A row that changes position under a volunteer's thumb puts the wrong verse on air.                                                                                                                                                                                                                                                                              |
| Page controls disabled while outside                                  | "Next page" has no meaning outside the pages; the return row is the only way back, so one control does one thing.                                                                                                                                                                                                                                               |
| Backend computes targets                                              | Frontend has no Bible data, and the other tablet gets the same answer from the same state broadcast.                                                                                                                                                                                                                                                            |
| Do not re-measure the Extra Verse; use the planned item's width       | David's call: "if we get an extra line, we get an extra line." Measuring cost a round trip to the overlay, a lock held while waiting, a timeout, and a plate width change mid push-up, to save a wrapped line on a rare long verse. A step is now one synchronous change. A very long verse (Esther 8:9) is a line or two taller on the narrow plate (Risk 11). |
| Same arrows as page controls, but in a separate column with a divider | Reuse of the glyph reads as "previous / next"; the separate column, the reference on each row, and the divider make mis-taps unlikely. Revisit if volunteers confuse them in testing (David: add features during testing).                                                                                                                                      |
| No confirmation on a step                                             | Speed matters when the pastor asks; the return row is one tap away, and the row says exactly what it will show.                                                                                                                                                                                                                                                 |
| Verse area has a 12rem minimum height                                 | Keeps the rows where the thumb expects them while verses of different lengths go by (Req 5.41). Found in Playwright: the strip moved 35px between a 2-verse page and a 1-verse Extra Verse. Cost: a little empty space under a short verse. Tune on a real tablet.                                                                                              |
| Widget has no step rows                                               | Widget space is tight; David confirmed Expanded View only. The widget still shows the on-air reference.                                                                                                                                                                                                                                                         |

#### Failure behavior

| Situation                                                       | Result                                                                                                                |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Step during a transition lock                                   | Rejected, nothing changes. The rows are disabled, so a rejection is a race with another tablet.                       |
| No verse before Genesis 1:1 / after Revelation 22:21            | Row not offered. A command for it is rejected.                                                                        |
| Overlay offline                                                 | The step is still recorded and the push-up sent; the overlay shows it when it reconnects (it is sent what is on air). |
| Force Clear / dismiss / auto-dismiss while an Extra Verse is on | The Extra Verse is cleared with the active item; the dismissal proceeds as for any item.                              |
| Another tablet steps                                            | State broadcast updates this tablet's rows and body; the modal stays open (item id unchanged).                        |
| Overlay reconnects                                              | Receives the Extra Verse (what is actually on air), not the planned page.                                             |
| Item replaced by another activation                             | Cursor cleared with the active copy; Expanded View closes (Req 5.27).                                                 |

#### Lifecycle questions (steering: feature completeness)

- _Access:_ Show a scripture, tap Expand, rows appear at the ends of the planned pages. No setup, no permissions beyond the existing lower-third commands (same roles as paging).
- _Prerequisites:_ the `kjv` table (already needed for lower thirds). If the overlay is offline the step still works.
- _State lives:_ backend memory only, on the active copy (like the active item). Not in the Session Manager, not in the database.
- _How the volunteer knows it worked:_ the row they tapped changes (or is replaced by the return row), the body shows the new verse and reference with the **Outside planned verses** tag, and the widget Active row shows the on-air reference.
- _First use versus normal use:_ none; nothing to configure.

#### Test checklist: references to check visually

| What to check                      | Reference(s)                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Shortest verse as a neighbor       | John 11:34-36 around 11:35 ("Jesus wept")                                                                                                   |
| Longest verse (plate height)       | Esther 8:8 → next (8:9); Esther 8:10 → previous (8:9). It takes the planned item's width, so expect a taller plate; check nothing overflows |
| Chapter boundary, back and forward | John 3:1 back → John 2:25; John 3:36 forward → John 4:1; Genesis 1:31 forward → Genesis 2:1                                                 |
| Book boundary                      | Genesis 50:26 forward → Exodus 1:1; Malachi 4:6 forward → Matthew 1:1 (testament change)                                                    |
| Hard stops                         | Genesis 1:1 (no previous row); Revelation 22:21 (no next row)                                                                               |
| Single-chapter books               | 3 John 1:14 forward → Jude 1:1; Obadiah 1:21 forward → Jonah 1:1                                                                            |
| Psalm titles (verse 0)             | Psalm 3:1 back → Psalm 3 title; back again → Psalm 2:12                                                                                     |
| Chain and return                   | Esther 8:7 (1 page) forward, forward, back, back: lands on the planned page                                                                 |
| Single page / multi page ends      | John 3:16 (both rows); John 3:1-5 (first page: top row only; last page: bottom row only; middle: neither)                                   |
| Reference is right at every moment | Watch the stream output while stepping: reference and verse always match                                                                    |
| Thumb test on a tablet             | Bottom (next) row versus **Dismiss and close** in the stacked layout                                                                        |
| Two tablets                        | Step on one; the other's rows and body follow                                                                                               |
| Width during steps                 | Wide planned item: its Extra Verses are wide too; narrow planned item: narrow. The plate width never changes while stepping                 |
| Auto-dismiss during an Extra Verse | Item with a timer: the Extra Verse dismisses when the timer fires                                                                           |

### Swipe-to-Reveal Implementation

_Note (session-manager design D6):_ the swipeable container is the shared `components/SwipeableRow.tsx` (with `SwipeableRow.css`). Besides swipes it reveals actions on keyboard focus, closes on blur or Escape, renders the row content before the action panels (Tab order), and has a click guard so a swipe never triggers the row's own button. On template rows the second, duplicate Go Live is `aria-hidden` and out of the Tab order.

Each row uses a swipeable container (e.g., CSS `transform: translateX()` with touch event handlers). Actions are revealed as icon+label buttons (icon on top, label below, 2.5rem × 2.5rem). Only one row may be swiped open at a time — opening a new row closes the previous.

### Widget Registration and Connection Indicator

The widget is registered with `widgetId: "lower-thirds"`, configurable per-dashboard via `widget_configurations`.

**Connection indicator state derivation** (from `LowerThirdState` → `ConnectionStatus`):

- `healthy`: `overlayConnected === true && overlayResolutionCorrect === true`
- `degraded`: `overlayConnected === true && overlayResolutionCorrect === false`
- `unhealthy`: `overlayConnected === false`

The indicator reflects only the overlay's connection and resolution. An earlier `inactive` state ("no lower-third templates") was removed: the design said it came from the database, but the code derived it from template items currently in the library, which exist only once their tokens are filled from the session manifest. A connected, working overlay therefore showed `inactive` before session details were entered, and the indicator stopped telling the volunteer anything useful (Req 5.1).

---

## Frontend — Overlay Page

### Route Registration

```typescript
// Outside ProtectedRoutes — no auth wrapper, no layout
<Route path="/overlay/lower-thirds" element={<LowerThirdOverlay />} />
```

### Component: `LowerThirdOverlay`

- Connects to `/overlay` namespace (no auth)
- Waits for `document.fonts.ready` before sending `overlay-ready` postMessage
- Sends heartbeat postMessages every 5s to parent (static wrapper health check)
- Renders Aspect Ratio Jail + active lower-third
- Handles all STO commands, reports phases via OTS
- Measures scripture in hidden container on `measure` command
- When receiving `STO_LOWER_THIRD_SHOW` for a scripture item with no cached pages, measures first, reports pages via `OTS_LOWER_THIRD_PAGES`, then animates
- A `show` command cancels any in-progress measurement for a different item (the measured item is no longer relevant)
- 15-second disconnect timeout for stuck graphic prevention (configurable via `OVERLAY_DISCONNECT_TIMEOUT_MS` env var, default 15000)
- Logs via `POST /api/overlay/logs`
- Force Clear: immediately sets `display: none`, reports `hidden`

### Animation Implementation

**Entrance**: Rhombus `scaleY(0→1)` from center (~200ms) → plate+text unfold right (~400ms)

**Exit**: Rhombus slides right as traveling curtain (~600ms) → rhombus `scaleY(1→0)` to center (~200ms)

**Push-up**: Container `overflow: hidden`, old `translateY(-100%)` + new `translateY(0)` (~300ms), plate height transitions

**Force Clear**: `display: none` — instant, no animation

### Aspect Ratio Jail CSS

```css
.aspect-ratio-jail {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: flex-start;
  aspect-ratio: 16 / 9;
  max-width: 100vw;
  max-height: 100vh;
  margin: auto;
  container-type: size;
  container-name: overlay;
}
.lower-third-container {
  margin-bottom: 15cqh;
  margin-left: 3cqw;
}
```

---

## Static Wrapper

### File: `packages/overlay/lower-thirds.html`

This is a static file directory, NOT an npm package. It does not participate in the build system. It is loaded directly by OBS via `file://` and documented in `docs/setup.md`.

```html
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      * {
        margin: 0;
        padding: 0;
      }
      html,
      body {
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: transparent;
      }
      iframe {
        border: none;
        width: 100%;
        height: 100%;
        display: none;
      }
    </style>
  </head>
  <body data-overlay-url="https://invisible.av/overlay/lower-thirds">
    <iframe id="overlay"></iframe>
    <script>
      const URL = document.body.dataset.overlayUrl;
      const iframe = document.getElementById("overlay");
      let loadTimer = null;
      let heartbeatTimer = null;

      function load() {
        iframe.src = URL;
        loadTimer = setTimeout(() => {
          iframe.src = "";
          setTimeout(load, 3000);
        }, 10000);
      }

      window.addEventListener("message", (e) => {
        if (e.data?.type === "overlay-ready") {
          clearTimeout(loadTimer);
          iframe.style.display = "block";
          resetHeartbeat();
        } else if (e.data?.type === "overlay-heartbeat") {
          resetHeartbeat();
        }
      });

      function resetHeartbeat() {
        clearTimeout(heartbeatTimer);
        heartbeatTimer = setTimeout(() => {
          iframe.style.display = "none";
          iframe.src = "";
          setTimeout(load, 3000);
        }, 10000);
      }

      load();
    </script>
  </body>
</html>
```

---

## Correctness Properties

1. **At most one active lower-third**: The service atomically swaps via push-up or clears via dismiss.
2. **Transition lock prevents race conditions**: No activate or dismiss accepted during `showing`/`dismissing`. Force Clear bypasses.
3. **Auto-dismiss timer isolation**: Each timer is per-item. Cancellation is explicit. A timer never dismisses a different item.
4. **No-auto-dismiss items are never auto-dismissed**: An item with `autoDismissMs: null` never has a timer started, regardless of the previous item's timer state.
5. **Backend phase is authoritative**: 5-second fallback advances state if overlay is unresponsive.
6. **Canonical JSON prevents false duplicates**: Stored in sorted-key form; compared directly.
7. **Library items are stable, and template items are fresh**: Template items are keyed by template ID and keep their list position. They are re-derived from the manifest on every manifest/template change (`_refreshTemplateItem`): unchanged content keeps the item as is; changed content replaces it in place with a new `id` so the on-air copy (which shares the old `id`) is never altered. Volunteer items maintain creation-time order regardless of edits (until a Session Manager load replaces them; after a load, template items come first, then the session's volunteer items in saved order).
8. **Single overlay client**: New connections forcibly disconnect the previous. No doubled graphics.
9. **Overlay connection status is visible**: The widget's connection indicator reflects real-time overlay connectivity and resolution correctness.
10. **A bad `startPage` never disturbs the screen**: `activate` with an invalid or unmeasured `startPage` is rejected before any state, timer, or overlay change. The library copy's `currentPage` is never modified by activation.
11. **The Expanded View never outlives its item**: it is open only while the item it was opened for is the Active item, so it cannot show stale or different verses.
12. **The reference on screen always matches the verse on screen**: an Extra Verse and its reference travel in one synthesized item through one push-up; the planned reference line is never shown over an Extra Verse.
13. **A bad or stale step never disturbs the screen**: `step-verse` is validated before any change (lock, position, neighbor exists), and there is nothing pending to push late: a step is one synchronous change, and anything that changes what is on air (force clear, dismiss, replacement) also clears the Extra Verse.
14. **Stepping out and back restores the planned page exactly**, and the library copy of the item is never modified by a step.
15. **Page controls and verse steps never change the screen at the same time**: `page-next` / `page-previous` are rejected while an Extra Verse is on screen.
16. **Verse Step Rows never change position**: previous is always the top row, next the bottom row; an unavailable row stays empty.

---

## Testing Strategy

### Unit Tests

- `LowerThirdService` — state transitions, transition lock, auto-dismiss lifecycle, template resolution, force clear, `activate` with `startPage` (valid, push-up, out-of-range, unmeasured, library copy untouched)
- `MetadataTemplateDao` — lower-third CRUD, canonical JSON, duplicate detection
- `LowerThirdModule` — command handling, ack responses, initial state
- `ExpandedScriptureModal` / Expand button — visibility (active scripture only), current-page verses only, pagination states, footer actions, auto-close when the item changes or is cleared, no reopen on re-activation
- `LowerThirdWidget` — sections, swipe actions, countdown, show-page popover (`PreviewDialog` is tested as a component only; the widget does not use it)
- `LowerThirdOverlay` — phase reporting, measurement, disconnect timeout, force clear; push-up applies the incoming item's width
- `ScriptureNavigator` — neighbor lookup inside a chapter, across chapters, across books, verse 0, both ends of the Bible
- `LowerThirdService` verse steps (`it.each` table over the state model above) — every allowed/rejected position, return restores page, chain out and back, the transition lock, clearing on force clear / auto-dismiss / hidden, no measurement and the planned item's width, library copy untouched, overlay reconnect payload, `page-next` rejected outside
- `ExpandedControlStrip`, `VerseStepRow`, `NextPagePreview` — visibility rules, fixed row positions, tags, disabled states, narrow stacking, accessible names, extra-verse body and widget Active row

### Integration Tests

- Full flow: add scripture → measure → activate (Show) → paginate → dismiss
- Expanded View: has no backend path of its own (it reuses `page-next`, `page-previous`, `dismiss-active`, `force-clear`), so those commands' existing integration tests cover it
- Show page: add multi-page scripture → measure → activate with `startPage` → overlay receives item at that page → Prev/Next continue from it; invalid `startPage` rejected with nothing sent to the overlay
- Auto-dismiss: activate with timer → verify dismiss fires → verify phase transitions
- Push-up: activate A → activate B → verify push-up command
- Template resolution: update manifest → verify library recomputes
- Overlay reconnect: disconnect → reconnect → verify skipEntrance
- Force Clear: mid-animation → force clear → verify instant hidden
- Verse steps: show scripture → step out → overlay receives push-up with a one-verse item → step back → overlay receives the planned page; step during lock rejected; the one-verse item takes the planned width and no `measure` is sent

### Overlay Integration Tests (Playwright)

- **Show**: backend sends show → overlay renders → reports `showing` then `visible`
- **Dismiss**: backend sends dismiss → overlay animates → reports `dismissing` then `hidden`
- **Push-up**: activate A → push-up B → verify content swap → reports `showing` then `visible`
- **Measurement**: send measure → verify correct PageBreakdown response
- **Disconnect timeout**: disconnect → wait 15s → verify local dismiss
- **Reconnect skipEntrance**: activate → disconnect → reconnect → immediate render, reports `visible`
- **Push-up width**: narrow scripture → push-up wide scripture → wrapper has the wide class and measured height; push back → narrow again
- **Reconnect after timer**: activate with auto-dismiss → disconnect → timer fires → reconnect → no render
- **Force Clear**: mid-animation → force-clear → instant hide, reports `hidden`
- **Resolution telemetry**: non-1920×1080 viewport → reports `isCorrect: false`

### Manual Testing

- OBS at 1920×1080: verify positioning, animations
- OBS wrong resolution: verify dashboard banner
- Scene switch: verify overlay stays connected
- Backend restart: verify overlay dismisses after 15s, reconnects cleanly

### Implementation notes (Verse Stepping)

- **Measurement queue (fixed).** The overlay used to keep ONE in-flight measurement and abort it on any new `measure`, `show` or `push-up`; an aborted measurement emitted nothing, so the backend waited 10 s and assumed a single page (wrong pagination for long scripture, and a dropped Verse Step measurement). `overlayEngine` now serializes measurements in a queue (`enqueueMeasurement`), never drops one, answers failures with a single-page fallback, replaces a waiting duplicate for the same item, and cancels only on teardown (Req 7.11). Measurement only touches hidden off-screen elements, so running it during an animation is safe.
- `LowerThirdState.verseStep` is computed lazily and cached by (active id, page, cursor): `getFullState()` runs on every emit and every client connect, and each recompute is two unindexed table scans (~5 ms each).
- Dashboard state keeps the PLANNED item as `active` (needed for the return path); the overlay's reconnect state (`getOverlayState`) swaps in the item actually on air.
