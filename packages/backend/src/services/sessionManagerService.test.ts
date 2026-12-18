import BetterSqlite3 from "better-sqlite3";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fc from "fast-check";
import { MAX_SESSIONS } from "@invisible-av-booth/shared";
import type { LiveActivity, SessionManagerState } from "@invisible-av-booth/shared";
import type { Database } from "better-sqlite3";
import { SessionManagerService } from "./sessionManagerService.js";
import { SessionManifestService } from "./sessionManifestService.js";
import { LowerThirdService } from "./lowerThirdService.js";
import { MetadataTemplateDao } from "../dao/metadataTemplateDao.js";
import { applySchema } from "../database/schema.js";
import { eventBus } from "../eventBus/eventBus.js";
import { BUS_SESSION_MANAGER_STATE_CHANGED, BUS_TEMPLATES_CHANGED } from "../eventBus/types.js";
import { logger } from "../logger.js";
import type { JwtPayload } from "./authService.js";

// The real manifest and lower-third services are used (they are internal logic, testing.md); only the live rule is
// injected so each test controls it directly.

const actor: JwtPayload = { sub: "user-1", username: "volunteer", role: "AvVolunteer", iat: 0, exp: 9999999999 };
const NOT_LIVE: LiveActivity = { livestream: false, recording: false };

let database: Database;
let templateDao: MetadataTemplateDao;
let manifestService: SessionManifestService;
let lowerThirdService: LowerThirdService;
let service: SessionManagerService;
let liveActivity: LiveActivity;

function createDatabase(): Database {
  const db = new BetterSqlite3(":memory:");
  db.pragma("foreign_keys = ON");
  applySchema(db);
  const insertVerse = db.prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)");
  insertVerse.run(1, 1, 1, "In the beginning God created the heaven and the earth.");
  insertVerse.run(1, 1, 2, "And the earth was without form, and void.");
  return db;
}

function insertLowerThirdTemplate(id: string, type: string, formatString: string): void {
  database
    .prepare("INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, lowerThirdType, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, id, "lower_third", formatString, "AvVolunteer", type, new Date().toISOString());
}

function build(): void {
  service?.destroy();
  service = new SessionManagerService(manifestService, lowerThirdService, () => liveActivity, templateDao);
}

function state(): SessionManagerState {
  return service.getState();
}

function selectedSummary(): SessionManagerState["sessions"][number] {
  return state().sessions.find((session) => session.id === state().selectedId)!;
}

function volunteerTitles(): string[] {
  return lowerThirdService
    .getLibrary()
    .filter((item) => item.source === "volunteer")
    .map((item) => (item.content as { title: string }).title);
}

function addLowerThird(title: string): void {
  lowerThirdService.addToLibrary({ type: "Title", content: { title } });
}

/** Two sessions: A (speaker Ann, one lower third) selected first, then B (speaker Bob, two lower thirds) selected. */
function prepareTwoSessions(): { a: string; b: string } {
  manifestService.update({ speaker: "Ann" }, actor);
  addLowerThird("A1");
  const a = state().selectedId;
  service.create(actor);
  manifestService.update({ speaker: "Bob" }, actor);
  addLowerThird("B1");
  addLowerThird("B2");
  return { a, b: state().selectedId };
}

beforeEach(() => {
  database = createDatabase();
  templateDao = new MetadataTemplateDao(database);
  liveActivity = NOT_LIVE;
  manifestService = new SessionManifestService(database, () => liveActivity);
  lowerThirdService = new LowerThirdService(templateDao, database, manifestService);
  lowerThirdService.setSendToOverlay(vi.fn());
  build();
});

afterEach(() => {
  service.destroy();
  lowerThirdService.destroy();
  eventBus.removeAllListeners();
  database.close();
  vi.restoreAllMocks();
});

// ── Initial state ─────────────────────────────────────────────────────────────

describe("initial state", () => {
  it("has exactly one empty session, selected", () => {
    const current = state();
    expect(current.sessions).toHaveLength(1);
    expect(current.selectedId).toBe(current.sessions[0]!.id);
    expect(current.sessions[0]).toEqual(expect.objectContaining({ speaker: "", title: "", lowerThirdCount: 0, hasData: false }));
    expect(current.maxSessions).toBe(MAX_SESSIONS);
  });
});

// ── Auto-save (snapshots) ─────────────────────────────────────────────────────

describe("auto-save", () => {
  it("saves manifest edits into the selected session", () => {
    manifestService.update({ speaker: "  Ann ", title: "Grace" }, actor);
    expect(selectedSummary()).toEqual(expect.objectContaining({ speaker: "Ann", title: "Grace", hasData: true }));
  });

  it("saves volunteer lower thirds and counts them", () => {
    addLowerThird("Welcome");
    expect(selectedSummary()).toEqual(expect.objectContaining({ lowerThirdCount: 1, hasData: true }));
  });

  it("continues while live (the lock is only for Session Manager commands)", () => {
    liveActivity = { livestream: true, recording: true };
    manifestService.update({ speaker: "Ann" }, actor);
    addLowerThird("Live add");
    expect(selectedSummary()).toEqual(expect.objectContaining({ speaker: "Ann", lowerThirdCount: 1 }));
  });

  it("swallows and logs a snapshot failure instead of breaking the emitting service", () => {
    const error = vi.spyOn(logger, "error");
    vi.spyOn(service, "_emitState").mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => manifestService.update({ speaker: "Ann" }, actor)).not.toThrow();
    expect(() => addLowerThird("Still works")).not.toThrow();
    expect(lowerThirdService.getLibrary()).toHaveLength(1);
    expect(error).toHaveBeenCalledWith("Session Manager failed to save the manifest", expect.anything());
    expect(error).toHaveBeenCalledWith("Session Manager failed to save the lower thirds", expect.anything());
  });
});

// ── Select ────────────────────────────────────────────────────────────────────

describe("select", () => {
  it("loads the target session's manifest and lower thirds, and restores them when switching back", () => {
    const { a, b } = prepareTwoSessions();

    const result = service.select(a, actor);
    expect(result).toEqual({ success: true, outcome: { kind: "selected", displayName: "Ann" } });
    expect(manifestService.get()).toEqual({ speaker: "Ann" });
    expect(volunteerTitles()).toEqual(["A1"]);

    service.select(b, actor);
    expect(manifestService.get()).toEqual({ speaker: "Bob" });
    expect(volunteerTitles()).toEqual(["B1", "B2"]);
  });

  it("force-clears an on-air lower third before loading", () => {
    const { a } = prepareTwoSessions();
    const onAir = lowerThirdService.getLibrary()[0]!;
    lowerThirdService.activate(onAir.id, true);
    service.select(a, actor);
    expect(lowerThirdService.getActive()).toBeNull();
  });

  it("does nothing for the already-selected session, even while live", () => {
    liveActivity = { livestream: true, recording: false };
    expect(service.select(state().selectedId, actor)).toEqual({ success: true, outcome: { kind: "already-selected" } });
  });

  it("reports SESSION_NOT_FOUND for an unknown id before checking Live", () => {
    liveActivity = { livestream: true, recording: false };
    expect(service.select("missing", actor)).toEqual({ success: false, code: "SESSION_NOT_FOUND" });
  });

  it("uses New Session as the display name of a session without a speaker", () => {
    const first = state().selectedId;
    service.create(actor);
    service.select(first, actor);
    const second = state().sessions[1]!.id;
    expect(service.select(second, actor)).toEqual({ success: true, outcome: { kind: "selected", displayName: "New Session" } });
  });

  it("**tripwire**: a load never writes one session's manifest together with another's items", () => {
    const { a, b } = prepareTwoSessions();
    for (let round = 0; round < 3; round++) {
      service.select(a, actor);
      service.select(b, actor);
    }
    service.select(a, actor);
    expect(state().sessions.map((session) => [session.speaker, session.lowerThirdCount])).toEqual([
      ["Ann", 1],
      ["Bob", 2],
    ]);
    expect(volunteerTitles()).toEqual(["A1"]);
  });

  it("broadcasts one library update per load (batched)", () => {
    const { a } = prepareTwoSessions();
    const handler = vi.fn();
    eventBus.subscribe("bus:lower-third:state:changed", handler);
    service.select(a, actor);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

// ── Create ────────────────────────────────────────────────────────────────────

describe("create", () => {
  it("appends an empty session, selects it and empties the live services", () => {
    manifestService.update({ speaker: "Ann", titleTemplateId: "tpl" }, actor);
    addLowerThird("A1");
    expect(service.create(actor)).toEqual({ success: true, outcome: { kind: "created" } });
    expect(state().sessions).toHaveLength(2);
    expect(state().selectedId).toBe(state().sessions[1]!.id);
    // A new session inherits nothing, not even template selections (Req 1.4).
    expect(manifestService.get()).toEqual({});
    expect(volunteerTitles()).toEqual([]);
  });

  it("refuses at the session limit", () => {
    for (let index = 1; index < MAX_SESSIONS; index++) service.create(actor);
    expect(state().sessions).toHaveLength(MAX_SESSIONS);
    expect(service.create(actor)).toEqual({ success: false, code: "SESSION_LIMIT_REACHED" });
    expect(state().sessions).toHaveLength(MAX_SESSIONS);
  });

  it("checks Live before the limit", () => {
    for (let index = 1; index < MAX_SESSIONS; index++) service.create(actor);
    liveActivity = { livestream: false, recording: true };
    expect(service.create(actor)).toEqual({ success: false, code: "RECORDING_ACTIVE" });
  });
});

// ── Delete ────────────────────────────────────────────────────────────────────

describe("delete", () => {
  it("removes a non-selected session and leaves the selection and live data alone", () => {
    const { a, b } = prepareTwoSessions();
    expect(service.delete(a, actor)).toEqual({ success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } });
    expect(state().sessions.map((session) => session.id)).toEqual([b]);
    expect(state().selectedId).toBe(b);
    expect(volunteerTitles()).toEqual(["B1", "B2"]);
  });

  it("allows deleting a non-selected session while live", () => {
    const { a } = prepareTwoSessions();
    liveActivity = { livestream: true, recording: true };
    expect(service.delete(a, actor).success).toBe(true);
  });

  it("deleting the selected session loads the next one", () => {
    const { a, b } = prepareTwoSessions();
    service.select(a, actor);
    expect(service.delete(a, actor)).toEqual({
      success: true,
      outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor", displayName: "Bob" },
    });
    expect(state().selectedId).toBe(b);
    expect(manifestService.get()).toEqual({ speaker: "Bob" });
  });

  it("deleting the selected last session loads the previous one", () => {
    const { a, b } = prepareTwoSessions();
    expect(service.delete(b, actor)).toEqual(expect.objectContaining({ outcome: expect.objectContaining({ replacement: "neighbor", displayName: "Ann" }) }));
    expect(state().selectedId).toBe(a);
    expect(volunteerTitles()).toEqual(["A1"]);
  });

  it("deleting the only session creates a fresh one", () => {
    const only = state().selectedId;
    manifestService.update({ speaker: "Ann" }, actor);
    expect(service.delete(only, actor)).toEqual({ success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "new" } });
    expect(state().sessions).toHaveLength(1);
    expect(state().selectedId).not.toBe(only);
    expect(manifestService.get()).toEqual({});
  });

  it("refuses deleting the selected session while live", () => {
    liveActivity = { livestream: true, recording: false };
    expect(service.delete(state().selectedId, actor)).toEqual({ success: false, code: "LIVESTREAM_ACTIVE" });
    expect(state().sessions).toHaveLength(1);
  });

  it("reports SESSION_NOT_FOUND for an unknown id", () => {
    expect(service.delete("missing", actor)).toEqual({ success: false, code: "SESSION_NOT_FOUND" });
  });
});

// ── Delete All ────────────────────────────────────────────────────────────────

describe("deleteAll", () => {
  it("is a no-op for exactly one empty session", () => {
    const before = state();
    expect(service.deleteAll(actor)).toEqual({ success: true, outcome: { kind: "nothing-to-clear" } });
    expect(state()).toEqual(before);
  });

  it("collapses several empty sessions to one", () => {
    service.create(actor);
    service.create(actor);
    expect(service.deleteAll(actor)).toEqual({ success: true, outcome: { kind: "deleted-all" } });
    expect(state().sessions).toHaveLength(1);
  });

  it("replaces sessions with data by one empty session and empties the live services", () => {
    prepareTwoSessions();
    const onAir = lowerThirdService.getLibrary()[0]!;
    lowerThirdService.activate(onAir.id, true);
    expect(service.deleteAll(actor)).toEqual({ success: true, outcome: { kind: "deleted-all" } });
    expect(state().sessions).toHaveLength(1);
    expect(state().sessions[0]!.hasData).toBe(false);
    expect(manifestService.get()).toEqual({});
    expect(lowerThirdService.getLibrary()).toEqual([]);
    expect(lowerThirdService.getActive()).toBeNull();
  });

  it("checks Live before nothing-to-clear", () => {
    liveActivity = { livestream: false, recording: true };
    expect(service.deleteAll(actor)).toEqual({ success: false, code: "RECORDING_ACTIVE" });
  });
});

// ── Live lock matrix ──────────────────────────────────────────────────────────

describe("live lock", () => {
  it.each`
    live                                      | code
    ${{ livestream: true, recording: false }} | ${"LIVESTREAM_ACTIVE"}
    ${{ livestream: false, recording: true }} | ${"RECORDING_ACTIVE"}
    ${{ livestream: true, recording: true }}  | ${"LIVESTREAM_ACTIVE"}
  `("with $live every blocked command returns $code and changes nothing", ({ live, code }: { live: LiveActivity; code: string }) => {
    const { a, b } = prepareTwoSessions();
    const before = state();
    liveActivity = live;
    expect(service.select(a, actor)).toEqual({ success: false, code });
    expect(service.create(actor)).toEqual({ success: false, code });
    expect(service.deleteAll(actor)).toEqual({ success: false, code });
    expect(service.delete(b, actor)).toEqual({ success: false, code });
    expect(state()).toEqual(before);
    expect(manifestService.get()).toEqual({ speaker: "Bob" });
  });

  it("reads the live rule at call time", () => {
    const { a } = prepareTwoSessions();
    liveActivity = { livestream: true, recording: false };
    expect(service.select(a, actor).success).toBe(false);
    liveActivity = NOT_LIVE;
    expect(service.select(a, actor).success).toBe(true);
  });
});

// ── _hasData / _pickNeighbor ──────────────────────────────────────────────────

describe("_hasData", () => {
  const item = {
    id: "i",
    type: "Title",
    style: "blue_rhombus",
    content: { title: "x" },
    autoDismissMs: null,
    source: "volunteer",
    templateId: null,
    templateName: null,
    used: false,
    createdAt: "",
    pages: null,
  } as const;
  it.each`
    scenario                      | manifest                                                | items     | expected
    ${"empty"}                    | ${{}}                                                   | ${[]}     | ${false}
    ${"template selections only"} | ${{ titleTemplateId: "t", descriptionTemplateId: "d" }} | ${[]}     | ${false}
    ${"speaker only spaces"}      | ${{ speaker: "  " }}                                    | ${[]}     | ${false}
    ${"speaker"}                  | ${{ speaker: "Ann" }}                                   | ${[]}     | ${true}
    ${"title"}                    | ${{ title: "Grace" }}                                   | ${[]}     | ${true}
    ${"scripture"}                | ${{ scripture: { bookId: 1, chapter: 1, verse: 1 } }}   | ${[]}     | ${true}
    ${"a volunteer lower third"}  | ${{}}                                                   | ${[item]} | ${true}
  `("$scenario → $expected", ({ manifest, items, expected }) => {
    expect(service._hasData({ id: "s", manifest, items })).toBe(expected);
  });
});

describe("_pickNeighbor", () => {
  it.each`
    removedIndex | remainingLength | expected
    ${0}         | ${0}            | ${-1}
    ${0}         | ${2}            | ${0}
    ${1}         | ${2}            | ${1}
    ${2}         | ${2}            | ${1}
  `("removed $removedIndex of a list now $remainingLength long → $expected", ({ removedIndex, remainingLength, expected }) => {
    expect(service._pickNeighbor(removedIndex, remainingLength)).toBe(expected);
  });
});

// ── Counts and templates ──────────────────────────────────────────────────────

describe("lower-third counts", () => {
  it("count for the selected session equals the live library length", () => {
    insertLowerThirdTemplate("lt-speaker", "Title", '{"title":"{Speaker}"}');
    insertLowerThirdTemplate("lt-static", "Title", '{"title":"Welcome"}');
    eventBus.emit(BUS_TEMPLATES_CHANGED, { action: "created", templateId: "lt-speaker" });
    manifestService.update({ speaker: "Ann" }, actor);
    addLowerThird("A1");
    expect(selectedSummary().lowerThirdCount).toBe(lowerThirdService.getLibrary().length);
    expect(selectedSummary().lowerThirdCount).toBe(3);
  });

  it("counts templates for sessions that are not loaded, and recounts them when templates change", () => {
    const { a } = prepareTwoSessions();
    const summaryOfA = (): SessionManagerState["sessions"][number] => state().sessions.find((session) => session.id === a)!;
    expect(summaryOfA().lowerThirdCount).toBe(1);

    insertLowerThirdTemplate("lt-speaker", "Title", '{"title":"{Speaker}"}');
    const broadcasts = vi.fn();
    eventBus.subscribe(BUS_SESSION_MANAGER_STATE_CHANGED, broadcasts);
    eventBus.emit(BUS_TEMPLATES_CHANGED, { action: "created", templateId: "lt-speaker" });

    expect(summaryOfA().lowerThirdCount).toBe(2);
    // The broadcast after the template change already carries the new count (no flash of a stale one).
    const lastBroadcast = broadcasts.mock.calls.at(-1)![0] as SessionManagerState;
    expect(lastBroadcast.sessions.find((session) => session.id === a)!.lowerThirdCount).toBe(2);
  });

  it("reads the template list once per state build, not once per session", () => {
    prepareTwoSessions();
    service.create(actor);
    const read = vi.spyOn(templateDao, "getLowerThirdTemplates");
    // Called directly: LowerThirdService also listens to BUS_TEMPLATES_CHANGED and does its own read.
    service._onTemplatesChanged();
    expect(read).toHaveBeenCalledTimes(1);
    service.getState();
    expect(read).toHaveBeenCalledTimes(1); // cached until the next template change
  });
});

// ── State emission ────────────────────────────────────────────────────────────

describe("state emission", () => {
  it("skips the broadcast when the summary did not change (lower-third phase events)", () => {
    addLowerThird("A1");
    const broadcasts = vi.fn();
    eventBus.subscribe(BUS_SESSION_MANAGER_STATE_CHANGED, broadcasts);
    const item = lowerThirdService.getLibrary()[0]!;
    lowerThirdService.activate(item.id); // phase events, no summary change
    lowerThirdService.reportPhase("visible");
    expect(broadcasts).not.toHaveBeenCalled();
  });

  it("getState() does not record a broadcast, so it never suppresses the next one", () => {
    service._emitState(); // record the current state as broadcast
    const broadcasts = vi.fn();
    eventBus.subscribe(BUS_SESSION_MANAGER_STATE_CHANGED, broadcasts);
    service.getState();
    service._emitState();
    expect(broadcasts).not.toHaveBeenCalled(); // unchanged since the last broadcast
    manifestService.update({ speaker: "Ann" }, actor);
    expect(broadcasts).toHaveBeenCalledTimes(1);
    expect((broadcasts.mock.calls[0]![0] as SessionManagerState).sessions[0]!.speaker).toBe("Ann");
  });
});

// ── Failure safety ────────────────────────────────────────────────────────────

describe("failure safety (Req 3.10)", () => {
  it("a load step that throws keeps the previous session selected with its data restored", () => {
    const { a, b } = prepareTwoSessions();
    const error = vi.spyOn(logger, "error");
    vi.spyOn(manifestService, "replace").mockImplementationOnce(() => {
      throw new Error("database busy");
    });

    expect(service.select(a, actor)).toEqual({ success: false, code: "INTERNAL_ERROR" });
    expect(state().selectedId).toBe(b);
    expect(manifestService.get()).toEqual({ speaker: "Bob" });
    expect(volunteerTitles()).toEqual(["B1", "B2"]);
    expect(error).toHaveBeenCalledWith("Session load failed; restoring the previous session", expect.anything());
  });

  it("a restore that also throws keeps the selection and re-syncs the session from the live services", () => {
    const { a, b } = prepareTwoSessions();
    const error = vi.spyOn(logger, "error");
    vi.spyOn(lowerThirdService, "replaceVolunteerItems").mockImplementation(() => {
      throw new Error("still broken");
    });

    expect(service.select(a, actor)).toEqual({ success: false, code: "INTERNAL_ERROR" });
    expect(state().selectedId).toBe(b);
    // The manifest replace succeeded both times (to A, then back to B); the items never changed.
    const selected = selectedSummary();
    expect(selected.speaker).toBe(manifestService.get().speaker ?? "");
    expect(selected.lowerThirdCount).toBe(lowerThirdService.getLibrary().filter((item) => item.source === "volunteer").length);
    expect(error).toHaveBeenCalledWith("Restoring the previous session failed; re-syncing it from the live services", expect.anything());
  });

  it.each(["create", "delete-selected", "delete-all"])("%s reports INTERNAL_ERROR and changes nothing when the load throws", (command) => {
    const { b } = prepareTwoSessions();
    vi.spyOn(manifestService, "replace").mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const before = state();
    const result = command === "create" ? service.create(actor) : command === "delete-all" ? service.deleteAll(actor) : service.delete(b, actor);
    expect(result).toEqual({ success: false, code: "INTERNAL_ERROR" });
    expect(state()).toEqual(before);
  });
});

// ── Logging (Req 12) ──────────────────────────────────────────────────────────

describe("logging", () => {
  it("logs user actions at INFO with the userId and ids, never names or titles", () => {
    const info = vi.spyOn(logger, "info");
    manifestService.update({ speaker: "Secret Speaker", title: "Secret Title" }, actor);
    const first = state().selectedId;
    service.create(actor);
    service.select(first, actor);
    service.deleteAll(actor);

    const calls = info.mock.calls as unknown as Array<[string, unknown]>;
    const sessionEntries = calls.filter(([message]) => /Session|sessions/.test(message) && !/manifest/.test(message));
    expect(sessionEntries.map(([message]) => message)).toEqual(["Session created", "Session selected", "All sessions deleted"]);
    for (const [, meta] of sessionEntries) expect(meta).toEqual(expect.objectContaining({ userId: "user-1" }));
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Secret/);
  });

  it("logs refusals at INFO and not-found at WARN", () => {
    const info = vi.spyOn(logger, "info");
    const warn = vi.spyOn(logger, "warn");
    liveActivity = { livestream: true, recording: false };
    service.create(actor);
    service.select("missing", actor);
    expect(info).toHaveBeenCalledWith("Session command refused", expect.objectContaining({ context: expect.objectContaining({ code: "LIVESTREAM_ACTIVE" }) }));
    expect(warn).toHaveBeenCalledWith("Session command for a session that does not exist", expect.anything());
  });

  it("does not log auto-saves", () => {
    const info = vi.spyOn(logger, "info");
    addLowerThird("A1");
    expect(info.mock.calls.filter(([message]) => /^Session(?! manifest)/.test(String(message)))).toEqual([]);
  });
});

// ── reset (test harness) ──────────────────────────────────────────────────────

describe("reset", () => {
  it("returns to one empty session and empties the live services without saving into the old session", () => {
    prepareTwoSessions();
    service.reset();
    expect(state().sessions).toHaveLength(1);
    expect(state().sessions[0]!.hasData).toBe(false);
    expect(manifestService.get()).toEqual({});
    expect(volunteerTitles()).toEqual([]);
  });
});

// ── Invariants (property-based, Req 11.8) ─────────────────────────────────────

describe("invariants", () => {
  type Step =
    | { kind: "select"; pick: number }
    | { kind: "create" }
    | { kind: "delete"; pick: number }
    | { kind: "delete-all" }
    | { kind: "edit-speaker"; speaker: string }
    | { kind: "add-lower-third"; title: string }
    | { kind: "toggle-live"; live: LiveActivity };

  const stepArbitrary: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant("select" as const), pick: fc.nat(30) }),
    fc.constant({ kind: "create" as const }),
    fc.record({ kind: fc.constant("delete" as const), pick: fc.nat(30) }),
    fc.constant({ kind: "delete-all" as const }),
    fc.record({ kind: fc.constant("edit-speaker" as const), speaker: fc.string({ maxLength: 8 }) }),
    fc.record({ kind: fc.constant("add-lower-third" as const), title: fc.string({ minLength: 1, maxLength: 8 }) }),
    fc.record({ kind: fc.constant("toggle-live" as const), live: fc.record({ livestream: fc.boolean(), recording: fc.boolean() }) }),
  );

  function pickId(pick: number): string {
    const sessions = state().sessions;
    // Occasionally aim at an id that does not exist, to exercise SESSION_NOT_FOUND.
    return pick % 7 === 6 ? "missing" : sessions[pick % sessions.length]!.id;
  }

  it("list non-empty, one selected, selected in list, at most MAX_SESSIONS, unique ids — after every step", () => {
    fc.assert(
      fc.property(fc.array(stepArbitrary, { maxLength: 40 }), (steps) => {
        service.reset();
        liveActivity = NOT_LIVE;
        for (const step of steps) {
          if (step.kind === "select") service.select(pickId(step.pick), actor);
          else if (step.kind === "create") service.create(actor);
          else if (step.kind === "delete") service.delete(pickId(step.pick), actor);
          else if (step.kind === "delete-all") service.deleteAll(actor);
          else if (step.kind === "edit-speaker") manifestService.update({ speaker: step.speaker }, actor);
          else if (step.kind === "add-lower-third") addLowerThird(step.title);
          else liveActivity = step.live;

          const current = state();
          const ids = current.sessions.map((session) => session.id);
          expect(ids.length).toBeGreaterThan(0);
          expect(ids.length).toBeLessThanOrEqual(MAX_SESSIONS);
          expect(new Set(ids).size).toBe(ids.length);
          expect(ids).toContain(current.selectedId);
          // The selected row always matches what the live services hold.
          const selected = current.sessions.find((session) => session.id === current.selectedId)!;
          expect(selected.speaker).toBe(manifestService.get().speaker?.trim() ?? "");
          expect(selected.lowerThirdCount).toBe(lowerThirdService.getLibrary().filter((item) => item.source === "volunteer").length);
        }
      }),
      { numRuns: 60 },
    );
  });
});
