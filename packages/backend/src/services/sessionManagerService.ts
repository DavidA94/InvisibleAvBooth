import { createId } from "@paralleldrive/cuid2";
import { MAX_SESSIONS, getSessionDisplayName } from "@invisible-av-booth/shared";
import type {
  LiveActivity,
  LowerThirdItem,
  LowerThirdState,
  SessionManagerErrorCode,
  SessionManagerResult,
  SessionManagerState,
  SessionSummary,
} from "@invisible-av-booth/shared";
import { eventBus } from "../eventBus/eventBus.js";
import { BUS_LOWER_THIRD_STATE_CHANGED, BUS_SESSION_MANAGER_STATE_CHANGED, BUS_SESSION_MANIFEST_UPDATED, BUS_TEMPLATES_CHANGED } from "../eventBus/types.js";
import type { MetadataTemplateDao, MetadataTemplateRow } from "../dao/metadataTemplateDao.js";
import type { SessionManifest } from "../gateway/modules/sessionManifest/types.js";
import type { JwtPayload } from "./authService.js";
import type { LowerThirdService } from "./lowerThirdService.js";
import type { SessionManifestService } from "./sessionManifestService.js";
import { logger } from "../logger.js";

/** What a session stores: the manifest and the volunteer lower thirds. Template items are derived, never stored (D2). */
export interface StoredSession {
  id: string;
  manifest: SessionManifest;
  items: LowerThirdItem[];
}

type SessionData = Pick<StoredSession, "manifest" | "items">;

/**
 * Owns the list of in-memory sessions and which one is selected (session-manager spec, design D1–D3).
 *
 * The live manifest (SessionManifestService) and library (LowerThirdService) stay authoritative. This service only
 * SNAPSHOTS them into the selected session whenever they change, and swaps their contents on load. Every snapshot is
 * a whole-state replacement, so a missed event heals on the next one. Nothing here is persisted; a backend restart
 * starts with one empty session, matching the live services, which also restart empty (Req 13.1).
 *
 * Load is a synchronous, guarded, apply-then-commit sequence (D3). The event bus is a synchronous EventEmitter, so
 * while `applying` is true every change event the load itself causes arrives (and is ignored) before `applying` is
 * reset. If the bus ever becomes asynchronous this guard stops working; the "no corruption during load" unit test
 * is the tripwire.
 *
 * Live protection comes from the shared rule injected as `getLiveActivity` and is pulled per command, never cached
 * (Req 14), so a restart during a stream or a hot-reloaded platform cannot leave a stale answer.
 */
export class SessionManagerService {
  private sessions: StoredSession[];
  private selectedId: string;
  private applying = false;
  private templateCache: MetadataTemplateRow[] | null = null;
  /** Per-session template count, keyed by the manifest it was computed for, so unchanged sessions are not recounted. */
  private readonly countCache = new Map<string, { manifestKey: string; count: number }>();
  /** Serialized form of the last broadcast state. Only the broadcast path updates it (see `_emitState`). */
  private lastEmitted: string | null = null;

  private readonly manifestHandler = (payload: { manifest: SessionManifest }): void => this._onManifestUpdated(payload);
  private readonly lowerThirdHandler = (state: LowerThirdState): void => this._onLowerThirdState(state);
  private readonly templatesHandler = (): void => this._onTemplatesChanged();

  constructor(
    private readonly manifestService: SessionManifestService,
    private readonly lowerThirdService: LowerThirdService,
    private readonly getLiveActivity: () => LiveActivity,
    private readonly templateDao: MetadataTemplateDao,
  ) {
    const initial = this.createEmptySession();
    this.sessions = [initial];
    this.selectedId = initial.id;
    eventBus.subscribe(BUS_SESSION_MANIFEST_UPDATED, this.manifestHandler);
    eventBus.subscribe(BUS_LOWER_THIRD_STATE_CHANGED, this.lowerThirdHandler);
    eventBus.subscribe(BUS_TEMPLATES_CHANGED, this.templatesHandler);
  }

  destroy(): void {
    eventBus.unsubscribe(BUS_SESSION_MANIFEST_UPDATED, this.manifestHandler);
    eventBus.unsubscribe(BUS_LOWER_THIRD_STATE_CHANGED, this.lowerThirdHandler);
    eventBus.unsubscribe(BUS_TEMPLATES_CHANGED, this.templatesHandler);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  getState(): SessionManagerState {
    const templates = this.getTemplates();
    return {
      sessions: this.sessions.map((session) => this._summarize(session, templates)),
      selectedId: this.selectedId,
      maxSessions: MAX_SESSIONS,
    };
  }

  /** Load another session (Req 3). Check order: not found → already selected (no Live check, Req 3.7) → Live. */
  select(sessionId: string, actor: JwtPayload): SessionManagerResult {
    const target = this.sessions.find((session) => session.id === sessionId);
    if (!target) return this.notFound("select", sessionId, actor);
    if (target.id === this.selectedId) return { success: true, outcome: { kind: "already-selected" } };
    const blocked = this.refuseIfLive("select", actor, { sessionId });
    if (blocked) return blocked;

    const applied = this._applySession(target, () => {
      this.selectedId = target.id;
    });
    if (!applied) return this.internalError("select", actor, { sessionId });
    logger.info("Session selected", { userId: actor.sub, context: { sessionId } });
    return { success: true, outcome: { kind: "selected", displayName: getSessionDisplayName(target.manifest.speaker) } };
  }

  /** New session (Req 5): Live → limit. Appended and selected only once the empty data is loaded (D3). */
  create(actor: JwtPayload): SessionManagerResult {
    const blocked = this.refuseIfLive("create", actor, {});
    if (blocked) return blocked;
    if (this.sessions.length >= MAX_SESSIONS) {
      logger.info("Session command refused", { userId: actor.sub, context: { command: "create", code: "SESSION_LIMIT_REACHED" } });
      return { success: false, code: "SESSION_LIMIT_REACHED" };
    }

    const session = this.createEmptySession();
    const applied = this._applySession(session, () => {
      this.sessions.push(session);
      this.selectedId = session.id;
    });
    if (!applied) return this.internalError("create", actor, {});
    logger.info("Session created", { userId: actor.sub, context: { sessionId: session.id } });
    return { success: true, outcome: { kind: "created" } };
  }

  /**
   * Delete one session (Req 6). A session that is not selected can be deleted at any time, including while Live
   * (Req 6.9). Deleting the selected one loads a neighbor (next, else previous), or a fresh session when it was the
   * last one, and is refused while Live.
   */
  delete(sessionId: string, actor: JwtPayload): SessionManagerResult {
    const index = this.sessions.findIndex((session) => session.id === sessionId);
    if (index === -1) return this.notFound("delete", sessionId, actor);

    if (sessionId !== this.selectedId) {
      this.sessions.splice(index, 1);
      this.countCache.delete(sessionId);
      this._emitState();
      logger.info("Session deleted", { userId: actor.sub, context: { sessionId, wasSelected: false } });
      return { success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } };
    }

    const blocked = this.refuseIfLive("delete", actor, { sessionId });
    if (blocked) return blocked;

    const remaining = this.sessions.filter((session) => session.id !== sessionId);
    const neighbor = remaining[this._pickNeighbor(index, remaining.length)];
    const replacement = neighbor ?? this.createEmptySession();
    const applied = this._applySession(replacement, () => {
      this.sessions = neighbor ? remaining : [replacement];
      this.selectedId = replacement.id;
      this.countCache.delete(sessionId);
    });
    if (!applied) return this.internalError("delete", actor, { sessionId });

    logger.info("Session deleted", { userId: actor.sub, context: { sessionId, wasSelected: true, selectedId: replacement.id } });
    return neighbor
      ? {
          success: true,
          outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor", displayName: getSessionDisplayName(neighbor.manifest.speaker) },
        }
      : { success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "new" } };
  }

  /**
   * Delete every session and start with one empty one (Req 7). Live is checked before "nothing to clear" (Req 7.6).
   * Only a single empty session is a no-op; several empty sessions collapse to one so a list of blank rows can always
   * be cleared with one tap (Req 7.4).
   */
  deleteAll(actor: JwtPayload): SessionManagerResult {
    const blocked = this.refuseIfLive("delete-all", actor, {});
    if (blocked) return blocked;
    const only = this.sessions[0];
    if (this.sessions.length === 1 && only && !this._hasData(only)) {
      logger.info("Session command had nothing to do", { userId: actor.sub, context: { command: "delete-all", outcome: "nothing-to-clear" } });
      return { success: true, outcome: { kind: "nothing-to-clear" } };
    }

    const removedIds = this.sessions.map((session) => session.id);
    const session = this.createEmptySession();
    const applied = this._applySession(session, () => {
      this.sessions = [session];
      this.selectedId = session.id;
      this.countCache.clear();
    });
    if (!applied) return this.internalError("delete-all", actor, {});
    logger.info("All sessions deleted", { userId: actor.sub, context: { removedCount: removedIds.length, removedIds, selectedId: session.id } });
    return { success: true, outcome: { kind: "deleted-all" } };
  }

  /**
   * Test-harness only: back to one empty selected session with the live services emptied to match. Runs under the
   * same guard as a load, so the emptying is not auto-saved into the session being thrown away.
   */
  reset(): void {
    const session = this.createEmptySession();
    this._applySession(session, () => {
      this.sessions = [session];
      this.selectedId = session.id;
      this.countCache.clear();
    });
  }

  // ── Testable internals (testing.md "Private by Convention") ──────────────

  /** The shared live rule mapped to a refusal code. A livestream wins over a recording in the message (Req 8.3). */
  _liveBlock(): "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | null {
    const live = this.getLiveActivity();
    if (live.livestream) return "LIVESTREAM_ACTIVE";
    if (live.recording) return "RECORDING_ACTIVE";
    return null;
  }

  /** Requirements Glossary "Session Data". Template selections and template-derived items do not count. */
  _hasData(session: StoredSession): boolean {
    const { speaker, title, scripture } = session.manifest;
    return !!speaker?.trim() || !!title?.trim() || !!scripture || session.items.length > 0;
  }

  _summarize(session: StoredSession, templates: MetadataTemplateRow[]): SessionSummary {
    return {
      id: session.id,
      speaker: session.manifest.speaker?.trim() ?? "",
      title: session.manifest.title?.trim() ?? "",
      lowerThirdCount: session.items.length + this.countTemplates(session, templates),
      hasData: this._hasData(session),
    };
  }

  /**
   * Index, in the list AFTER removal, of the session to select when the selected one at `removedIndex` is deleted:
   * the next one (which slid into `removedIndex`), or the previous one when the last was removed. -1 when empty.
   */
  _pickNeighbor(removedIndex: number, remainingLength: number): number {
    if (remainingLength === 0) return -1;
    return Math.min(removedIndex, remainingLength - 1);
  }

  /**
   * Load `target` into the live services, then run `commit` (which changes the list and selection). Apply-then-
   * commit (D3, Req 3.10): the selection only moves after every step succeeded, so a throw can never leave it
   * pointing at a half-loaded session. On failure the previously selected session's data is restored. If the
   * restore also throws, the still-selected session is re-synced from whatever the live services now hold, so the
   * stored session matches what every client sees. Returns false on failure; the caller acknowledges a failure.
   */
  _applySession(target: SessionData, commit: () => void): boolean {
    const previous = this.selected();
    const previousData: SessionData = structuredClone({ manifest: previous.manifest, items: previous.items });
    this.applying = true;
    try {
      try {
        this.loadIntoLiveServices(target);
        commit();
        return true;
      } catch (error) {
        logger.error("Session load failed; restoring the previous session", { context: { error: String(error), sessionId: previous.id } });
        try {
          this.loadIntoLiveServices(previousData);
        } catch (restoreError) {
          logger.error("Restoring the previous session failed; re-syncing it from the live services", {
            context: { error: String(restoreError), sessionId: previous.id },
          });
          previous.manifest = structuredClone(this.manifestService.get());
          previous.items = structuredClone(this.lowerThirdService.getLibrary().filter((item) => item.source === "volunteer"));
        }
        return false;
      }
    } finally {
      this.applying = false;
      this._emitState();
    }
  }

  /**
   * Snapshot handlers (D1). Each one catches its own errors: the bus is a synchronous EventEmitter, so a throw here
   * would propagate into the service that emitted (for example LowerThirdService.activate with a graphic going on
   * air, Req 11.9). A missed snapshot heals on the next event.
   */
  _onManifestUpdated({ manifest }: { manifest: SessionManifest }): void {
    if (this.applying) return;
    try {
      this.selected().manifest = structuredClone(manifest);
      this._emitState();
    } catch (error) {
      logger.error("Session Manager failed to save the manifest", { context: { error: String(error) } });
    }
  }

  _onLowerThirdState(state: LowerThirdState): void {
    if (this.applying) return;
    try {
      const selected = this.selected();
      const items = state.library.filter((item) => item.source === "volunteer");
      // Lower-third state fires on every animation phase and overlay heartbeat; skip the clone when nothing changed.
      if (JSON.stringify(items) !== JSON.stringify(selected.items)) selected.items = structuredClone(items);
      this._emitState();
    } catch (error) {
      logger.error("Session Manager failed to save the lower thirds", { context: { error: String(error) } });
    }
  }

  /** Template edits change what each session's templates produce, including sessions that are not loaded (Req 2.8). */
  _onTemplatesChanged(): void {
    try {
      this.templateCache = null;
      this.countCache.clear();
      this._emitState();
    } catch (error) {
      logger.error("Session Manager failed to recount after a template change", { context: { error: String(error) } });
    }
  }

  /**
   * Broadcast the state only when it differs from the last broadcast. Lower-third events are frequent and usually
   * do not change any summary; clients must not receive identical session lists over and over.
   */
  _emitState(): void {
    const state = this.getState();
    const serialized = JSON.stringify(state);
    if (serialized === this.lastEmitted) return;
    this.lastEmitted = serialized;
    eventBus.emit(BUS_SESSION_MANAGER_STATE_CHANGED, state);
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private selected(): StoredSession {
    const selected = this.sessions.find((session) => session.id === this.selectedId);
    // Invariant (Req 11.8): the selected id is always in the list. Reaching this means a bug, not a user error.
    if (!selected) throw new Error("Session Manager invariant broken: selected session missing");
    return selected;
  }

  private createEmptySession(): StoredSession {
    return { id: createId(), manifest: {}, items: [] };
  }

  /** Force-clear first so nothing from the previous session stays on air (Req 3.3); one library emit for the load. */
  private loadIntoLiveServices(data: SessionData): void {
    this.lowerThirdService.runBatched(() => {
      this.lowerThirdService.forceClear();
      this.manifestService.replace(data.manifest);
      this.lowerThirdService.replaceVolunteerItems(data.items);
    });
  }

  private getTemplates(): MetadataTemplateRow[] {
    this.templateCache ??= this.templateDao.getLowerThirdTemplates();
    return this.templateCache;
  }

  private countTemplates(session: StoredSession, templates: MetadataTemplateRow[]): number {
    const manifestKey = JSON.stringify(session.manifest);
    const cached = this.countCache.get(session.id);
    if (cached && cached.manifestKey === manifestKey) return cached.count;
    const count = this.lowerThirdService.countResolvableTemplates(session.manifest, templates);
    this.countCache.set(session.id, { manifestKey, count });
    return count;
  }

  private refuseIfLive(command: string, actor: JwtPayload, context: Record<string, string>): SessionManagerResult | null {
    const code = this._liveBlock();
    if (!code) return null;
    logger.info("Session command refused", { userId: actor.sub, context: { command, code, ...context } });
    return { success: false, code };
  }

  private notFound(command: string, sessionId: string, actor: JwtPayload): SessionManagerResult {
    logger.warn("Session command for a session that does not exist", { userId: actor.sub, context: { command, sessionId } });
    return { success: false, code: "SESSION_NOT_FOUND" };
  }

  private internalError(command: string, actor: JwtPayload, context: Record<string, string>): SessionManagerResult {
    const code: SessionManagerErrorCode = "INTERNAL_ERROR";
    logger.error("Session command failed", { userId: actor.sub, context: { command, code, ...context } });
    return { success: false, code };
  }
}
