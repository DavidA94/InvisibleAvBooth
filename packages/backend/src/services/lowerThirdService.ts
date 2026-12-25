import type { Database } from "better-sqlite3";
import type {
  LowerThirdItem,
  LowerThirdState,
  LowerThirdType,
  LowerThirdStyle,
  AnimationPhase,
  AddLowerThirdInput,
  EditLowerThirdInput,
  TitleContent,
  TitleSubtitleContent,
  ScriptureContent,
  VerseData,
  PageBreakdown,
  PageInfo,
  VerseStepDirection,
  VerseStepState,
  StepTarget,
  ExtraVerse,
} from "@invisible-av-booth/shared";
import type { ScriptureReference, SessionManifestFields } from "@invisible-av-booth/shared";
import { formatLocalDate, formatScripture, formatStepReference } from "@invisible-av-booth/shared";
import { createId } from "@paralleldrive/cuid2";

type Result<T, E> = { success: true; value: T } | { success: false; error: E };
import type { MetadataTemplateDao, MetadataTemplateRow } from "../dao/metadataTemplateDao.js";
import type { SessionManifestService } from "./sessionManifestService.js";
import { eventBus } from "../eventBus/eventBus.js";
import { BUS_LOWER_THIRD_STATE_CHANGED, BUS_SESSION_MANIFEST_UPDATED, BUS_TEMPLATES_CHANGED } from "../eventBus/types.js";
import { logger } from "../logger.js";
import { ScriptureNavigator } from "./scriptureNavigator.js";
import type { LocatedVerse } from "./scriptureNavigator.js";

const TOKEN_PATTERN = /\{(\w+)\}/g;
const DEFAULT_STYLE: LowerThirdStyle = "blue_rhombus";
const FALLBACK_TIMEOUT_MS = 5000;
const MEASUREMENT_TIMEOUT_MS = 10000;
const DISCONNECT_TIMEOUT_MS = 15000;
/**
 * How long a Verse Step waits for the overlay to measure the extra verse before assuming the narrow,
 * single-page layout (lower-thirds spec Req 4.22). Deliberately much shorter than MEASUREMENT_TIMEOUT_MS:
 * that one covers background library measurements, whereas here a volunteer has just tapped and the
 * controls are locked until we answer. A wrong plate width is cosmetic; a tap that seems ignored is not.
 */
export const VERSE_STEP_MEASURE_TIMEOUT_MS = 2000;
/** Cap on the text hint sent with each step target. The UI cuts it to one line with CSS; this only bounds the payload. */
const STEP_HINT_MAX_CHARS = 100;

/** Where the on-air verse is relative to the planned range (Req 4.16). Only exists on the active copy. */
interface VerseCursor {
  side: "before" | "after";
  /** 1 = the verse right next to the planned range. */
  steps: number;
  verse: LocatedVerse;
  /** Set when the step commits: id of the synthesized item and the width the overlay measured, so a reconnecting overlay gets the same plate. */
  committed?: { itemId: string; useWideWidth: boolean };
}

/** What one step tap will do from the current position (design "State model"). */
type StepPlan = { kind: "verse"; cursor: VerseCursor } | { kind: "return"; page: number };

/** A step out whose verse is being measured by the overlay. Holds the transition lock until it commits or is cancelled. */
interface PendingStep {
  /** Guards against a late measurement result or timeout acting on a step that was cancelled or replaced. */
  token: number;
  cursor: VerseCursor;
  /** Id of the synthesized item, used to recognise its measurement result in `reportPages`. */
  itemId: string;
  timer: ReturnType<typeof setTimeout>;
}

/** Paging is meaningless while an Extra Verse is on screen (Req 4.20); the return row is the way back. */
const OUTSIDE_RANGE_PAGING_ERROR = "Return to the planned verses first";

export class LowerThirdService {
  private active: LowerThirdItem | null = null;
  private library: LowerThirdItem[] = [];
  private phase: AnimationPhase = "hidden";
  private autoDismissAt: string | null = null;
  private autoDismissTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private measurementTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private overlayConnected = false;
  private overlayResolutionCorrect = false;
  private overlayResolution: { width: number; height: number } | null = null;
  private overlayStale = false;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  // runBatched() bookkeeping: while depth > 0, emitState() only records that an emit is owed.
  private batchDepth = 0;
  private batchEmitPending = false;
  // Verse stepping (Req 4.16-4.27). Cursor is null while the planned pages are on screen.
  private verseCursor: VerseCursor | null = null;
  private pendingStep: PendingStep | null = null;
  private stepCounter = 0;
  // Targets are computed from database lookups, so they are cached and recomputed only when their inputs change.
  private verseStepCache: { key: string; value: VerseStepState | null } | null = null;

  // Callbacks set by the socket gateway to send commands to the overlay
  private sendToOverlay: ((event: string, data?: unknown) => void) | null = null;

  constructor(
    private readonly dao: MetadataTemplateDao,
    private readonly database: Database,
    private readonly manifestService: SessionManifestService,
    private readonly navigator: ScriptureNavigator = new ScriptureNavigator(database),
  ) {
    eventBus.subscribe(BUS_SESSION_MANIFEST_UPDATED, () => this.recomputeTemplateItems());
    eventBus.subscribe(BUS_TEMPLATES_CHANGED, () => this.recomputeTemplateItems());
  }

  // ── Overlay Communication ─────────────────────────────────────────────────

  setSendToOverlay(emitter: (event: string, data?: unknown) => void): void {
    this.sendToOverlay = emitter;
  }

  setOverlayConnected(connected: boolean): void {
    this.overlayConnected = connected;
    // A new connection reports its own size; never keep showing the previous client's.
    this.overlayResolution = null;
    if (connected) {
      this.overlayStale = false;
      if (this.staleTimer) {
        clearTimeout(this.staleTimer);
        this.staleTimer = null;
      }
    } else if (this.active) {
      // Req 8.8: Mark active item as stale after 15s of overlay disconnect
      this.staleTimer = setTimeout(() => {
        this.staleTimer = null;
        if (this.active && !this.overlayConnected) {
          this.overlayStale = true;
          this.emitState();
        }
      }, DISCONNECT_TIMEOUT_MS);
    }
    this.emitState();
  }

  getOverlayConnected(): boolean {
    return this.overlayConnected;
  }

  /**
   * Overlay size telemetry (Req 2.5, 2.8). Logs the reported size once per change so a "degraded"
   * indicator can be explained from app.log (wrong source size, display scaling, or a second page
   * connected as the overlay). Repeated identical reports (e.g. resize events that end at the same
   * size) are not logged again.
   */
  handleResolutionReport(data: { width: number; height: number; isCorrect: boolean }): void {
    const previous = this.overlayResolution;
    const changed = !previous || previous.width !== data.width || previous.height !== data.height || this.overlayResolutionCorrect !== data.isCorrect;
    this.overlayResolutionCorrect = data.isCorrect;
    this.overlayResolution = { width: data.width, height: data.height };
    if (changed) {
      if (data.isCorrect) {
        logger.info("Overlay resolution correct", { context: { width: data.width, height: data.height } });
      } else {
        logger.warn("Overlay resolution incorrect", { context: { width: data.width, height: data.height, expected: "1920x1080" } });
      }
    }
    this.emitState();
  }

  // ── Library Management ────────────────────────────────────────────────────

  getLibrary(): LowerThirdItem[] {
    return this.library;
  }

  addToLibrary(input: AddLowerThirdInput): Result<LowerThirdItem, string> {
    const item = this.buildItem(input, "volunteer");
    if (!item.success) return item;
    this.library.push(item.value);
    if (item.value.type === "Scripture" && this.overlayConnected) {
      this.requestMeasurement(item.value);
    }
    this.emitState();
    return item;
  }

  removeFromLibrary(itemId: string): Result<void, string> {
    const index = this.library.findIndex((item) => item.id === itemId);
    if (index === -1) return { success: false, error: "Item not found" };
    const item = this.library[index]!;
    if (item.source === "template") return { success: false, error: "Cannot delete template-derived items" };
    if (this.active?.id === itemId) return { success: false, error: "Cannot delete the active item" };
    this.library.splice(index, 1);
    this.emitState();
    return { success: true, value: undefined };
  }

  editLibraryItem(itemId: string, patch: EditLowerThirdInput): Result<LowerThirdItem, string> {
    const index = this.library.findIndex((item) => item.id === itemId);
    if (index === -1) return { success: false, error: "Item not found" };
    const item = this.library[index]!;
    if (item.source === "template") return { success: false, error: "Cannot edit template-derived items" };
    if (this.active?.id === itemId) return { success: false, error: "Cannot edit the active item" };

    if (patch.content) {
      const content = this.resolveContent(item.type, patch.content);
      if (!content.success) return content;
      item.content = content.value;
      if (item.type === "Scripture") {
        item.pages = null;
        this.requestMeasurement(item);
      }
    }
    if (patch.autoDismissMs !== undefined) {
      item.autoDismissMs = patch.autoDismissMs ?? null;
    }
    this.library[index] = item;
    this.emitState();
    return { success: true, value: item };
  }

  /**
   * Swap every volunteer item for a saved session's items (Session Manager load, session-manager Req 3.2, 4.6).
   *
   * Template items are left alone: they are derived from the manifest, and the manifest replace that precedes this
   * call has already recomputed them. So after a load the library lists template items first, then the session's
   * volunteer items in their saved order (Req 3.2 accepts this).
   *
   * Copies, never the caller's objects: `markUsed` and `reportPages` mutate library items in place, and the caller's
   * array is the stored session. Aliasing would let on-air bookkeeping silently edit a saved session.
   *
   * Does not touch `active` and refuses nothing: the caller force-clears first and owns the Live rule.
   */
  replaceVolunteerItems(items: LowerThirdItem[]): void {
    for (const item of this.library) {
      if (item.source === "volunteer") this.clearMeasurementTimeout(item.id);
    }
    const copies = structuredClone(items);
    this.library = [...this.library.filter((item) => item.source !== "volunteer"), ...copies];
    if (this.overlayConnected) {
      for (const item of copies) {
        if (item.type === "Scripture" && item.pages === null) this.requestMeasurement(item);
      }
    }
    this.emitState();
  }

  /**
   * How many lower thirds the templates would produce for `manifest`, without building them. Used by the Session
   * Manager to count sessions that are not loaded (Req 2.5). It shares `_templateProducesItem` with the library
   * build, so a row's count and the library cannot disagree. The template list is a parameter so the caller can read
   * it once for many sessions instead of querying per session.
   */
  countResolvableTemplates(manifest: SessionManifestFields, templates: MetadataTemplateRow[]): number {
    return templates.filter((template) => this._templateProducesItem(template, manifest)).length;
  }

  /**
   * Run `callback` with state emits deferred, then emit once if anything asked to. A Session Manager load does a
   * force-clear, a manifest replace (which recomputes template items) and a volunteer swap; without batching every
   * client would receive three library updates, two of them a half-loaded mix. Re-entrant calls join the outer
   * batch. The emit still happens if the callback throws, so listeners never keep a stale view.
   */
  runBatched(callback: () => void): void {
    this.batchDepth++;
    try {
      callback();
    } finally {
      this.batchDepth--;
      if (this.batchDepth === 0 && this.batchEmitPending) {
        this.batchEmitPending = false;
        this.emitState();
      }
    }
  }

  // ── Activation & Dismiss ──────────────────────────────────────────────────

  /**
   * Put a library item on air.
   *
   * `startPage` (1-based) lets the volunteer start a multi-page scripture partway through instead of
   * showing page 1 and tapping Next repeatedly (lower-thirds spec Req 4.14-4.15, supersedes Risk 4).
   * It rides on the normal activate path so the transition lock, push-up detection, auto-dismiss and
   * phase tracking run exactly once; the overlay needs no new event because show/push-up already carry
   * the whole item including `pages.currentPage`.
   *
   * Validation happens BEFORE any state change: a bad request must never disturb what is on air.
   */
  activate(itemId: string, skipAnimation = false, startPage?: number): Result<void, string> {
    if (this.isTransitionLocked()) return { success: false, error: "Transition in progress" };

    const item = this.library.find((item) => item.id === itemId);
    if (!item) return { success: false, error: "Item not found in library" };

    const page = this._resolveStartPage(item, startPage);
    if (!page.success) return page;

    // Re-showing always starts on the planned page, never on a leftover Extra Verse (Req 4.27).
    this.verseCursor = null;

    if (this.active) {
      // Push-up transition
      this.cancelAutoDismiss();
      const previous = this.active;
      this.active = this._buildActiveCopy(item, page.value);
      this.markUsed(itemId);
      if (skipAnimation) {
        this.phase = "visible";
        this.sendToOverlay?.("sto:lower-third:show", { item: this.active, skipEntrance: true });
      } else {
        this.phase = "showing";
        this.startFallbackTimer();
        this.sendToOverlay?.("sto:lower-third:push-up", { item: this.active });
      }
      this.startAutoDismissIfNeeded();
      this.returnToLibrary(previous);
    } else {
      // Fresh show
      this.active = this._buildActiveCopy(item, page.value);
      this.markUsed(itemId);
      if (skipAnimation) {
        this.phase = "visible";
        this.sendToOverlay?.("sto:lower-third:show", { item: this.active, skipEntrance: true });
      } else {
        this.phase = "showing";
        this.startFallbackTimer();
        this.sendToOverlay?.("sto:lower-third:show", { item: this.active });
      }
      this.startAutoDismissIfNeeded();
    }

    this.emitState();
    return { success: true, value: undefined };
  }

  dismissActive(): Result<void, string> {
    if (this.isTransitionLocked()) return { success: false, error: "Transition in progress" };
    if (!this.active) return { success: false, error: "Nothing active" };

    this.cancelAutoDismiss();
    this.phase = "dismissing";
    this.startFallbackTimer();
    this.sendToOverlay?.("sto:lower-third:dismiss", {});
    this.emitState();
    return { success: true, value: undefined };
  }

  forceClear(): void {
    this._resetVerseStep();
    this.cancelAutoDismiss();
    this.cancelFallbackTimer();
    const previous = this.active;
    this.active = null;
    this.phase = "hidden";
    this.autoDismissAt = null;
    this.sendToOverlay?.("sto:lower-third:force-clear", {});
    if (previous) this.returnToLibrary(previous);
    this.emitState();
  }

  // ── Phase Tracking ────────────────────────────────────────────────────────

  reportPhase(phase: AnimationPhase): void {
    this.cancelFallbackTimer();
    this.phase = phase;

    if (phase === "hidden") {
      const previous = this.active;
      this.active = null;
      this.autoDismissAt = null;
      this._resetVerseStep();
      if (previous) this.returnToLibrary(previous);
    }

    this.emitState();
  }

  // ── Page Navigation ───────────────────────────────────────────────────────

  pageNext(): Result<void, string> {
    if (this.isTransitionLocked()) return { success: false, error: "Transition in progress" };
    if (this.verseCursor) return { success: false, error: OUTSIDE_RANGE_PAGING_ERROR };
    if (!this.active?.pages) return { success: false, error: "No paginated content" };
    if (this.active.pages.currentPage >= this.active.pages.totalPages) return { success: false, error: "Already on last page" };

    this.active.pages.currentPage++;
    this.phase = "showing";
    this.startFallbackTimer();
    this.sendToOverlay?.("sto:lower-third:page", { page: this.active.pages.currentPage });
    this.emitState();
    return { success: true, value: undefined };
  }

  pagePrevious(): Result<void, string> {
    if (this.isTransitionLocked()) return { success: false, error: "Transition in progress" };
    if (this.verseCursor) return { success: false, error: OUTSIDE_RANGE_PAGING_ERROR };
    if (!this.active?.pages) return { success: false, error: "No paginated content" };
    if (this.active.pages.currentPage <= 1) return { success: false, error: "Already on first page" };

    this.active.pages.currentPage--;
    this.phase = "showing";
    this.startFallbackTimer();
    this.sendToOverlay?.("sto:lower-third:page", { page: this.active.pages.currentPage });
    this.emitState();
    return { success: true, value: undefined };
  }

  // ── Verse Stepping ────────────────────────────────────────────────────────
  //
  // Lets the volunteer put exactly one verse outside the planned range on screen (the verse the pastor
  // just decided to read), and walk further one verse at a time, then come back. See lower-thirds
  // design "Verse Stepping". Nothing here touches the library item or any saved session: the Extra Verse
  // is a one-verse item synthesized per step and pushed with the normal push-up, so the reference line
  // and the verse always travel together (correctness property 12).

  stepVerse(direction: VerseStepDirection, userId?: string): Result<void, string> {
    const resolved = this._resolveStep(direction);
    if (!resolved.success) return resolved;
    const plan = resolved.value;

    if (plan.kind === "return") {
      this._returnToPlannedPage(plan.page);
    } else {
      this._beginStepMeasurement(plan.cursor);
    }

    const destination = plan.kind === "return" ? "planned pages" : formatStepReference(this._cursorReference(plan.cursor));
    logger.info("Verse step", { userId, context: { direction, kind: plan.kind, destination } });
    return { success: true, value: undefined };
  }

  /**
   * Decide what a step tap would do, rejecting anything not allowed. Runs before ANY state change or
   * overlay message (Req 4.19): a rejected step must never blank, replace or half-update the screen.
   */
  _resolveStep(direction: VerseStepDirection): Result<StepPlan, string> {
    if (this.isTransitionLocked()) return { success: false, error: "Transition in progress" };
    if (!this.active || this.active.type !== "Scripture") return { success: false, error: "No scripture is active" };
    const plan = this._planStep(direction);
    if (!plan) return { success: false, error: direction === "previous" ? "No earlier verse to show" : "No later verse to show" };
    return { success: true, value: plan };
  }

  /**
   * What a step in `direction` does from the current position, or null when none is offered. The one
   * place the state model lives: both `_resolveStep` (what a tap does) and `_computeVerseStep` (which
   * rows to offer) call it, so what is offered and what is allowed cannot disagree.
   */
  _planStep(direction: VerseStepDirection): StepPlan | null {
    const active = this.active;
    if (!active || active.type !== "Scripture") return null;
    const content = active.content as ScriptureContent;
    const planned = content.verses;
    if (planned.length === 0) return null;
    const bookId = content.reference.bookId;
    const chapter = content.reference.chapter;
    const goingBack = direction === "previous";
    const cursor = this.verseCursor;

    if (!cursor) {
      // On a planned page. Only the ends of the range offer a step; the page controls own the middle.
      const currentPage = active.pages?.currentPage ?? 1;
      const totalPages = active.pages?.totalPages ?? 1;
      if (goingBack ? currentPage > 1 : currentPage < totalPages) return null;
      const edge = goingBack ? planned[0]! : planned[planned.length - 1]!;
      const neighbor = this._neighbor({ bookId, chapter, verseNumber: edge.verseNumber }, goingBack);
      return neighbor ? { kind: "verse", cursor: { side: goingBack ? "before" : "after", steps: 1, verse: neighbor } } : null;
    }

    // Outside the range. Moving away from the planned verses goes further out; moving toward them comes back.
    const movingOutward = (cursor.side === "before") === goingBack;
    if (!movingOutward && cursor.steps === 1) {
      return { kind: "return", page: cursor.side === "before" ? 1 : (active.pages?.totalPages ?? 1) };
    }
    const neighbor = this._neighbor(cursor.verse, goingBack);
    if (!neighbor) return null;
    return { kind: "verse", cursor: { side: cursor.side, steps: cursor.steps + (movingOutward ? 1 : -1), verse: neighbor } };
  }

  private _neighbor(from: { bookId: number; chapter: number; verseNumber: number }, goingBack: boolean): LocatedVerse | null {
    return goingBack ? this.navigator.getVerseBefore(from) : this.navigator.getVerseAfter(from);
  }

  /**
   * Step out: have the overlay measure the one verse (so a long verse gets the right plate width), then
   * push it. Holds the transition lock while waiting. If the overlay is offline or slow we assume the
   * narrow single-page layout and continue (Req 4.22): a step must never hang on measurement.
   */
  _beginStepMeasurement(cursor: VerseCursor): void {
    const token = ++this.stepCounter;
    const itemId = this._stepItemId(token);
    const timer = setTimeout(() => {
      logger.warn("Verse step measurement timed out, assuming narrow single page", { context: { itemId } });
      this._commitStep(token, undefined);
    }, VERSE_STEP_MEASURE_TIMEOUT_MS);
    this.pendingStep = { token, cursor, itemId, timer };

    if (!this.overlayConnected) {
      this._commitStep(token, undefined);
      return;
    }
    this.sendToOverlay?.("sto:lower-third:measure", {
      itemId,
      verses: [{ verseNumber: cursor.verse.verseNumber, text: cursor.verse.text }],
      reference: formatStepReference(this._cursorReference(cursor)),
    });
    this.emitState();
  }

  /** Finish a step out. `measured` is the overlay's result, or undefined to use the narrow fallback. */
  _commitStep(token: number, measured: PageBreakdown | undefined): void {
    const pending = this.pendingStep;
    if (!pending || pending.token !== token) return;
    clearTimeout(pending.timer);
    this.pendingStep = null;
    if (!this.active) return;

    // A verse is never split across pages, so the answer is always one page. Normalised here (rather than
    // trusting the result) because the overlay filters verses by page start/end and a stray extra page
    // would show nothing.
    const verseNumber = pending.cursor.verse.verseNumber;
    const pages: PageBreakdown = {
      totalPages: 1,
      currentPage: 1,
      pages: [{ pageNumber: 1, startVerse: verseNumber, endVerse: verseNumber }],
      useWideWidth: measured?.useWideWidth ?? false,
    };
    this.verseCursor = { ...pending.cursor, committed: { itemId: pending.itemId, useWideWidth: pages.useWideWidth } };
    this._pushToOverlay(this._buildStepItem(pending.cursor, pending.itemId, pages));
    this.emitState();
  }

  /** Step back onto the planned pages. No measurement needed: the pages were measured when the item was added. */
  _returnToPlannedPage(page: number): void {
    if (!this.active) return;
    this.verseCursor = null;
    if (this.active.pages) this.active.pages.currentPage = page;
    this._pushToOverlay(this.active);
    this.emitState();
  }

  private _pushToOverlay(item: LowerThirdItem): void {
    this.phase = "showing";
    this.startFallbackTimer();
    this.sendToOverlay?.("sto:lower-third:push-up", { item });
  }

  /**
   * The one-verse item that goes to the overlay for an Extra Verse.
   *
   * Its id is `<activeId>:step:<n>`, NOT the active item's id. `reportPages` writes a result into the
   * active item whenever ids match, so reusing the id would overwrite the planned page breakdown with
   * this one-verse result and break the return path.
   */
  _buildStepItem(cursor: VerseCursor, itemId: string, pages: PageBreakdown | null): LowerThirdItem {
    const active = this.active!;
    const reference = this._cursorReference(cursor);
    return {
      ...active,
      id: itemId,
      content: {
        reference,
        formattedReference: formatStepReference(reference),
        verses: [{ verseNumber: cursor.verse.verseNumber, text: cursor.verse.text }],
      },
      pages,
    };
  }

  /** The item the overlay should be showing right now (Extra Verse if stepped out, otherwise the active copy). */
  _buildOverlayItem(): LowerThirdItem | null {
    const cursor = this.verseCursor;
    if (!this.active || !cursor?.committed) return this.active;
    const verseNumber = cursor.verse.verseNumber;
    const pages: PageBreakdown = {
      totalPages: 1,
      currentPage: 1,
      pages: [{ pageNumber: 1, startVerse: verseNumber, endVerse: verseNumber }],
      useWideWidth: cursor.committed.useWideWidth,
    };
    return this._buildStepItem(cursor, cursor.committed.itemId, pages);
  }

  _stepItemId(token: number): string {
    return `${this.active?.id ?? "none"}:step:${token}`;
  }

  private _cursorReference(cursor: VerseCursor): ScriptureReference {
    return { bookId: cursor.verse.bookId, chapter: cursor.verse.chapter, verse: cursor.verse.verseNumber };
  }

  /** Cancel a step waiting on a measurement. Anything that changes what is on air must call this (Req 4.22). */
  _cancelPendingStep(): void {
    if (!this.pendingStep) return;
    clearTimeout(this.pendingStep.timer);
    this.pendingStep = null;
  }

  private _resetVerseStep(): void {
    this._cancelPendingStep();
    this.verseCursor = null;
  }

  /**
   * Verse-step state for the dashboard (Req 4.23), recomputed only when its inputs change. It needs
   * database lookups, and `getFullState` runs on every state emit and every client connect.
   */
  private _getVerseStep(): VerseStepState | null {
    const active = this.active;
    if (!active || active.type !== "Scripture") return null;
    const cursor = this.verseCursor;
    const key = [
      active.id,
      active.pages?.currentPage ?? 1,
      active.pages?.totalPages ?? 1,
      cursor ? `${cursor.side}${cursor.steps}:${cursor.verse.bookId}.${cursor.verse.chapter}.${cursor.verse.verseNumber}` : "-",
    ].join("|");
    if (this.verseStepCache?.key === key) return this.verseStepCache.value;
    const value = this._computeVerseStep();
    this.verseStepCache = { key, value };
    return value;
  }

  _computeVerseStep(): VerseStepState | null {
    const active = this.active;
    if (!active || active.type !== "Scripture") return null;
    const cursor = this.verseCursor;
    const outside: ExtraVerse | null = cursor
      ? {
          side: cursor.side,
          steps: cursor.steps,
          reference: this._cursorReference(cursor),
          formattedReference: formatStepReference(this._cursorReference(cursor)),
          verse: { verseNumber: cursor.verse.verseNumber, text: cursor.verse.text },
        }
      : null;
    return {
      outside,
      previous: this._targetFor(this._planStep("previous")),
      next: this._targetFor(this._planStep("next")),
    };
  }

  /** Describe a plan for the UI: where it goes, what it starts with, and whether it jumps a chapter or book. */
  private _targetFor(plan: StepPlan | null): StepTarget | null {
    if (!plan || !this.active) return null;
    const content = this.active.content as ScriptureContent;
    // What is on screen now, to decide whether the tap jumps a chapter or book.
    const onScreen = this.verseCursor ? this.verseCursor.verse : { bookId: content.reference.bookId, chapter: content.reference.chapter };

    if (plan.kind === "verse") {
      const verse = plan.cursor.verse;
      const crossesBook = verse.bookId !== onScreen.bookId;
      return {
        kind: "verse",
        reference: this._cursorReference(plan.cursor),
        hintText: verse.text.slice(0, STEP_HINT_MAX_CHARS),
        crossesChapter: crossesBook || verse.chapter !== onScreen.chapter,
        crossesBook,
      };
    }

    const page = this.active.pages?.pages[plan.page - 1] ?? this._wholeRangePage(content);
    const crossesBook = content.reference.bookId !== onScreen.bookId;
    const firstVerse = content.verses.find((verse) => verse.verseNumber === page.startVerse);
    return {
      kind: "return",
      reference: {
        bookId: content.reference.bookId,
        chapter: content.reference.chapter,
        verse: page.startVerse,
        ...(page.endVerse !== page.startVerse ? { verseEnd: page.endVerse } : {}),
      },
      hintText: (firstVerse?.text ?? "").slice(0, STEP_HINT_MAX_CHARS),
      crossesChapter: crossesBook || content.reference.chapter !== onScreen.chapter,
      crossesBook,
    };
  }

  /** Stand-in page for an item whose pages were never measured: the whole range is one page. */
  private _wholeRangePage(content: ScriptureContent): PageInfo {
    return { pageNumber: 1, startVerse: content.verses[0]!.verseNumber, endVerse: content.verses[content.verses.length - 1]!.verseNumber };
  }

  // ── Measurement ───────────────────────────────────────────────────────────

  reportPages(itemId: string, pages: PageBreakdown): void {
    // A pending Verse Step is waiting for exactly this result. Checked first because the step's item id is
    // never in the library, so falling through would silently drop the result and leave the lock held.
    if (this.pendingStep && this.pendingStep.itemId === itemId) {
      this._commitStep(this.pendingStep.token, pages);
      return;
    }
    this.clearMeasurementTimeout(itemId);
    const item = this.library.find((item) => item.id === itemId);
    if (item) {
      item.pages = pages;
      this.emitState();
    }
    if (this.active?.id === itemId) {
      this.active.pages = pages;
      this.emitState();
    }
  }

  getPendingMeasurements(): LowerThirdItem[] {
    return this.library.filter((item) => item.type === "Scripture" && item.pages === null);
  }

  requestMeasurement(item: LowerThirdItem): void {
    if (item.type !== "Scripture") return;
    const content = item.content as ScriptureContent;
    if (!content.verses || content.verses.length === 0) return;

    this.sendToOverlay?.("sto:lower-third:measure", { itemId: item.id, verses: content.verses, reference: content.formattedReference });

    // Start measurement timeout. A second request for the same item replaces the first timer instead of leaking it.
    this.clearMeasurementTimeout(item.id);
    const timer = setTimeout(() => {
      this.measurementTimers.delete(item.id);
      // Look up THIS item. The lookup used to shadow `item` (`(item) => item.id === item.id`), which always matched
      // the first library item: if that one had pages, the item that actually timed out never got the fallback and
      // stayed "Pending" forever. Session loads make that reachable (many measurements at once).
      const current = this.library.find((candidate) => candidate.id === item.id);
      // Gone (swapped out by a session load, or a template item that stopped resolving): nothing to fall back for.
      if (!current) return;
      if (!current.pages) {
        logger.warn("Scripture measurement timed out, assuming single page", { context: { itemId: item.id } });
        const fallbackPages: PageBreakdown = {
          totalPages: 1,
          currentPage: 1,
          pages: [{ pageNumber: 1, startVerse: content.verses![0]!.verseNumber, endVerse: content.verses![content.verses!.length - 1]!.verseNumber }],
          useWideWidth: false,
        };
        this.reportPages(item.id, fallbackPages);
      }
    }, MEASUREMENT_TIMEOUT_MS);
    this.measurementTimers.set(item.id, timer);
  }

  // ── State ─────────────────────────────────────────────────────────────────

  getFullState(): LowerThirdState {
    return {
      active: this.active,
      library: this.library,
      phase: this.phase,
      autoDismissAt: this.autoDismissAt,
      overlayConnected: this.overlayConnected,
      overlayResolutionCorrect: this.overlayResolutionCorrect,
      overlayResolution: this.overlayResolution,
      transitionLocked: this.isTransitionLocked(),
      overlayStale: this.overlayStale,
      verseStep: this._getVerseStep(),
    };
  }

  /**
   * State for a (re)connecting overlay. Same as the dashboard's, except `active` is what is actually on
   * air: the Extra Verse when one is shown, not the planned page the dashboard keeps for the return
   * path (Req 4.25). Without this, an overlay that reconnects mid-step would redraw the wrong verses.
   */
  getOverlayState(): LowerThirdState {
    return { ...this.getFullState(), active: this._buildOverlayItem() };
  }

  getActive(): LowerThirdItem | null {
    return this.active;
  }

  getAnimationPhase(): AnimationPhase {
    return this.phase;
  }

  isTransitionLocked(): boolean {
    // A pending Verse Step counts as locked so the dashboard disables its controls while the overlay
    // measures, and so activate/dismiss/page commands cannot slip in between the tap and the push-up.
    return this.phase === "showing" || this.phase === "dismissing" || this.pendingStep !== null;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  destroy(): void {
    this.cancelAutoDismiss();
    this.cancelFallbackTimer();
    if (this.staleTimer) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
    for (const timer of this.measurementTimers.values()) clearTimeout(timer);
    this.measurementTimers.clear();
    this._cancelPendingStep();
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private emitState(): void {
    if (this.batchDepth > 0) {
      this.batchEmitPending = true;
      return;
    }
    eventBus.emit(BUS_LOWER_THIRD_STATE_CHANGED, this.getFullState());
  }

  private recomputeTemplateItems(): void {
    const manifest = this.manifestService.get();
    const templates = this.dao.getLowerThirdTemplates();

    // Remove template items that are no longer resolvable (unless active). A dropped item's measurement timer is
    // cleared too, so it cannot fire later for an item that is gone.
    this.library = this.library.filter((item) => {
      if (item.source !== "template") return true;
      if (this.active?.id === item.id) return true;
      const template = templates.find((template) => template.id === item.templateId);
      const keep = !!template && this._templateProducesItem(template, manifest);
      if (!keep) this.clearMeasurementTimeout(item.id);
      return keep;
    });

    // Add newly resolvable templates, and refresh the ones already in the library.
    for (const template of templates) {
      if (!this._templateProducesItem(template, manifest)) continue;

      const item = this.buildTemplateItem(template, manifest);
      if (!item) continue;

      const index = this.library.findIndex((existing) => existing.templateId === template.id);
      if (index === -1) {
        this.library.push(item);
        if (item.type === "Scripture" && this.overlayConnected) {
          this.requestMeasurement(item);
        }
      } else {
        this._refreshTemplateItem(index, item);
      }
    }

    this.emitState();
  }

  /**
   * Bring an existing template-derived library item in line with the current manifest and template.
   *
   * Template items are a pure function of (template, manifest), so they must follow the manifest. Before
   * this existed, an item was built once and never touched again: changing the speaker from "CJ" to "BA"
   * left "CJ" in the Speaker lower third until the manifest was cleared.
   *
   * When the content changed the item is REPLACED IN PLACE with a fresh id instead of mutated:
   *  - The on-air copy shares the library item's id (see `_buildActiveCopy`). Keeping the id would make
   *    the row claim to be on air with text that is not on screen, and a late `reportPages` for the new
   *    scripture would overwrite the on-air item's page breakdown. A new id keeps what is on air frozen
   *    and offers the updated text as a normal, not-yet-shown item.
   *  - `used` resets for free, since the volunteer has not shown this text yet.
   *  - The list position is kept so rows do not jump while the volunteer is reaching for one.
   * When nothing changed the item is left alone, so the id, `used` flag and measured pages survive
   * unrelated manifest edits (e.g. changing only the stream title template).
   */
  _refreshTemplateItem(index: number, fresh: LowerThirdItem): void {
    const existing = this.library[index]!;
    const unchanged =
      existing.type === fresh.type &&
      existing.autoDismissMs === fresh.autoDismissMs &&
      existing.templateName === fresh.templateName &&
      JSON.stringify(existing.content) === JSON.stringify(fresh.content);
    if (unchanged) return;

    this.clearMeasurementTimeout(existing.id);
    this.library[index] = { ...fresh, createdAt: existing.createdAt };
    if (fresh.type === "Scripture" && this.overlayConnected) {
      this.requestMeasurement(fresh);
    }
  }

  /**
   * Whether `template` produces a library item for `manifest`. The ONE test shared by the library build
   * (`recomputeTemplateItems`) and the Session Manager count (`countResolvableTemplates`), so they cannot disagree.
   *
   * - Every token the template uses must have a value. Speaker and title are trimmed, matching
   *   `SessionManifestService.computeManifestReady`: a value that is only spaces is empty. (Without the trim, such a
   *   value produced a lower third showing blank text; session-manager Req 2.5.)
   * - A Scripture-type template needs a scripture even if its text has no {Scripture} token, because
   *   `buildTemplateItem` cannot build its content without one.
   */
  _templateProducesItem(template: MetadataTemplateRow, manifest: SessionManifestFields): boolean {
    if (template.lowerThirdType === "Scripture" && !manifest.scripture) return false;
    const json = JSON.parse(template.formatString) as Record<string, string>;
    for (const value of Object.values(json)) {
      TOKEN_PATTERN.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = TOKEN_PATTERN.exec(value)) !== null) {
        const token = match[1];
        if (token === "Date") continue;
        if (token === "Speaker" && !manifest.speaker?.trim()) return false;
        if (token === "Title" && !manifest.title?.trim()) return false;
        if (token === "Scripture" && !manifest.scripture) return false;
      }
    }
    return true;
  }

  private buildTemplateItem(template: MetadataTemplateRow, manifest: SessionManifestFields): LowerThirdItem | null {
    const json = JSON.parse(template.formatString) as Record<string, string>;
    // replaceAll: a template may use a token more than once (e.g. "{Speaker} - {Speaker}").
    const interpolate = (text: string): string =>
      text
        .replaceAll("{Speaker}", manifest.speaker ?? "")
        .replaceAll("{Title}", manifest.title ?? "")
        .replaceAll("{Date}", formatLocalDate())
        .replaceAll("{Scripture}", manifest.scripture ? formatScripture(manifest.scripture) : "");

    let content: TitleContent | TitleSubtitleContent | ScriptureContent;
    const type = template.lowerThirdType as LowerThirdType;

    if (type === "Scripture") {
      if (!manifest.scripture) return null;
      const verses = this.lookupVerses(manifest.scripture);
      content = { reference: manifest.scripture, formattedReference: formatScripture(manifest.scripture), verses };
    } else if (type === "TitleSubtitle") {
      content = { title: interpolate(json["title"] ?? ""), subtitle: interpolate(json["subtitle"] ?? "") };
    } else {
      content = { title: interpolate(json["title"] ?? "") };
    }

    return {
      id: createId(),
      type,
      style: DEFAULT_STYLE,
      content,
      autoDismissMs: template.autoDismissMs ?? null,
      source: "template",
      templateId: template.id,
      templateName: template.name,
      used: false,
      createdAt: new Date().toISOString(),
      pages: null,
    };
  }

  private buildItem(input: AddLowerThirdInput, source: "volunteer"): Result<LowerThirdItem, string> {
    const content = this.resolveContent(input.type, input.content);
    if (!content.success) return content;

    const item: LowerThirdItem = {
      id: createId(),
      type: input.type,
      style: DEFAULT_STYLE,
      content: content.value,
      autoDismissMs: input.autoDismissMs ?? null,
      source,
      templateId: null,
      templateName: null,
      used: false,
      createdAt: new Date().toISOString(),
      pages: null,
    };

    // For scripture, look up verses
    if (input.type === "Scripture") {
      const reference = (input.content as { reference: ScriptureReference }).reference;
      const verses = this.lookupVerses(reference);
      if (verses.length === 0) {
        return { success: false, error: `Scripture not found: ${formatScripture(reference)}` };
      }
      (item.content as ScriptureContent).verses = verses;
    }

    return { success: true, value: item };
  }

  private resolveContent(
    type: LowerThirdType,
    content: TitleContent | TitleSubtitleContent | { reference: ScriptureReference },
  ): Result<TitleContent | TitleSubtitleContent | ScriptureContent, string> {
    if (type === "Scripture") {
      const reference = (content as { reference: ScriptureReference }).reference;
      const verses = this.lookupVerses(reference);
      if (verses.length === 0) return { success: false, error: `Scripture not found: ${formatScripture(reference)}` };
      return { success: true, value: { reference: reference, formattedReference: formatScripture(reference), verses } };
    }
    return { success: true, value: content as TitleContent | TitleSubtitleContent };
  }

  private lookupVerses(ref: ScriptureReference): VerseData[] {
    const endVerse = ref.verseEnd ?? ref.verse;
    const rows = this.database
      .prepare("SELECT VERSENO, VERSETEXT FROM kjv WHERE BOOKID = ? AND CHAPTERNO = ? AND VERSENO >= ? AND VERSENO <= ? ORDER BY VERSENO")
      .all(ref.bookId, ref.chapter, ref.verse, endVerse) as Array<{ VERSENO: number; VERSETEXT: string }>;
    return rows.map((row) => ({ verseNumber: row.VERSENO, text: row.VERSETEXT }));
  }

  /**
   * Validate a requested start page for an item about to go on air. Omitted means page 1.
   * Rejects (rather than clamps) bad values: silently showing a different page than the volunteer
   * tapped would put the wrong verses on the stream.
   */
  _resolveStartPage(item: LowerThirdItem, startPage: number | undefined): Result<number, string> {
    if (startPage === undefined) return { success: true, value: 1 };
    if (!item.pages) return { success: false, error: "Pages not measured yet" };
    if (!Number.isInteger(startPage) || startPage < 1 || startPage > item.pages.totalPages) {
      return { success: false, error: `Page ${startPage} is out of range (1-${item.pages.totalPages})` };
    }
    return { success: true, value: startPage };
  }

  /**
   * The copy of a library item that goes on air. Only this copy carries the chosen page; the library
   * item keeps its own `currentPage` so a later plain Show always starts on page 1.
   */
  _buildActiveCopy(item: LowerThirdItem, page: number): LowerThirdItem {
    return { ...item, used: true, pages: item.pages ? { ...item.pages, currentPage: page } : null };
  }

  private markUsed(itemId: string): void {
    const item = this.library.find((item) => item.id === itemId);
    if (item) item.used = true;
  }

  private returnToLibrary(_item: LowerThirdItem): void {
    // Template items just deactivate (they're already in the library by templateId)
    // Volunteer items return to the library if they were removed
    // In our model, items stay in the library while active (with badge), so nothing to do
  }

  private startAutoDismissIfNeeded(): void {
    if (!this.active?.autoDismissMs) return;
    const dismissAt = new Date(Date.now() + this.active.autoDismissMs).toISOString();
    this.autoDismissAt = dismissAt;
    this.autoDismissTimer = setTimeout(() => {
      this.autoDismissTimer = null;
      this.autoDismissAt = null;
      // A step still waiting on a measurement must not push over the dismissal that is starting.
      this._cancelPendingStep();
      this.phase = "dismissing";
      this.startFallbackTimer();
      this.sendToOverlay?.("sto:lower-third:dismiss", {});
      this.emitState();
    }, this.active.autoDismissMs);
  }

  private cancelAutoDismiss(): void {
    if (this.autoDismissTimer) {
      clearTimeout(this.autoDismissTimer);
      this.autoDismissTimer = null;
    }
    this.autoDismissAt = null;
  }

  private startFallbackTimer(): void {
    this.cancelFallbackTimer();
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      logger.warn("Overlay unresponsive — advancing phase via fallback", { context: { currentPhase: this.phase } });
      if (this.phase === "showing") {
        this.phase = "visible";
      } else if (this.phase === "dismissing") {
        this.phase = "hidden";
        const previous = this.active;
        this.active = null;
        this.autoDismissAt = null;
        this._resetVerseStep();
        if (previous) this.returnToLibrary(previous);
      }
      this.emitState();
    }, FALLBACK_TIMEOUT_MS);
  }

  private cancelFallbackTimer(): void {
    if (this.fallbackTimer) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private clearMeasurementTimeout(itemId: string): void {
    const timer = this.measurementTimers.get(itemId);
    if (timer) {
      clearTimeout(timer);
      this.measurementTimers.delete(itemId);
    }
  }
}
