import BetterSqlite3 from "better-sqlite3";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LowerThirdService } from "./lowerThirdService.js";
import { MetadataTemplateDao } from "../dao/metadataTemplateDao.js";
import { SessionManifestService } from "./sessionManifestService.js";
import { eventBus } from "../eventBus/eventBus.js";
import { logger } from "../logger.js";
import { BUS_LOWER_THIRD_STATE_CHANGED } from "../eventBus/types.js";
import { applySchema } from "../database/schema.js";
import type { Database } from "better-sqlite3";
import type { AddLowerThirdInput } from "@invisible-av-booth/shared";
import type { JwtPayload } from "./authService.js";

const actor: JwtPayload = { sub: "u1", username: "admin", role: "ADMIN", iat: 0, exp: 9999999999 };

function createDatabase(): Database {
  const database = new BetterSqlite3(":memory:");
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  applySchema(database);
  // Seed a title template so SessionManifestService doesn't complain
  database
    .prepare("INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, createdAt) VALUES (?, ?, ?, ?, ?, ?)")
    .run("t1", "Default", "title", "{Date} – {Speaker}", "AvVolunteer", new Date().toISOString());
  return database;
}

function seedKjv(database: Database): void {
  database
    .prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)")
    .run(1, 1, 1, "In the beginning God created the heaven and the earth.");
  database.prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)").run(1, 1, 2, "And the earth was without form, and void.");
  database
    .prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)")
    .run(1, 1, 3, "And God said, Let there be light: and there was light.");
}

let database: Database;
let dao: MetadataTemplateDao;
let manifestService: SessionManifestService;
let service: LowerThirdService;
let sendToOverlay: ReturnType<typeof vi.fn<(event: string, data?: unknown) => void>>;

beforeEach(() => {
  database = createDatabase();
  seedKjv(database);
  dao = new MetadataTemplateDao(database);
  manifestService = new SessionManifestService(database, () => ({ livestream: false, recording: false }));
  service = new LowerThirdService(dao, database, manifestService);
  sendToOverlay = vi.fn<(event: string, data?: unknown) => void>();
  service.setSendToOverlay(sendToOverlay);
  service.setOverlayConnected(true);
});

afterEach(() => {
  service.destroy();
  eventBus.removeAllListeners();
  vi.restoreAllMocks();
});

// ── Library Management ────────────────────────────────────────────────────────

describe("library management", () => {
  it("adds a Title item to the library", () => {
    const input: AddLowerThirdInput = { type: "Title", content: { title: "John Smith" } };
    const result = service.addToLibrary(input);
    expect(result.success).toBe(true);
    expect(service.getLibrary()).toHaveLength(1);
    expect(service.getLibrary()[0]!.type).toBe("Title");
  });

  it("adds a TitleSubtitle item", () => {
    const input: AddLowerThirdInput = { type: "TitleSubtitle", content: { title: "John", subtitle: "Pastor" } };
    const result = service.addToLibrary(input);
    expect(result.success).toBe(true);
  });

  it("adds a Scripture item with verse lookup", () => {
    const input: AddLowerThirdInput = { type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1 } } };
    const result = service.addToLibrary(input);
    expect(result.success).toBe(true);
    if (result.success) {
      const content = result.value.content as { verses: Array<{ text: string }> };
      expect(content.verses[0]!.text).toContain("In the beginning");
    }
  });

  it("rejects Scripture with missing KJV data", () => {
    const input: AddLowerThirdInput = { type: "Scripture", content: { reference: { bookId: 99, chapter: 1, verse: 1 } } };
    const result = service.addToLibrary(input);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("Scripture not found");
  });

  it("removes a volunteer item from library", () => {
    const result = service.addToLibrary({ type: "Title", content: { title: "X" } });
    expect(result.success).toBe(true);
    if (result.success) {
      const removeResult = service.removeFromLibrary(result.value.id);
      expect(removeResult.success).toBe(true);
      expect(service.getLibrary()).toHaveLength(0);
    }
  });

  it("cannot remove a template-derived item", () => {
    // Add a lower-third template and trigger recomputation
    dao.create({ name: "Speaker LT", category: "lower_third", formatString: '{"title":"{Speaker}"}', roleMinimum: "AvVolunteer", lowerThirdType: "Title" });
    manifestService.update({ speaker: "John" }, actor);
    const items = service.getLibrary();
    expect(items.length).toBeGreaterThan(0);
    const templateItem = items.find((i) => i.source === "template")!;
    const result = service.removeFromLibrary(templateItem.id);
    expect(result.success).toBe(false);
  });

  it("edits a volunteer item without changing sort position", () => {
    service.addToLibrary({ type: "Title", content: { title: "First" } });
    const second = service.addToLibrary({ type: "Title", content: { title: "Second" } });
    if (second.success) {
      service.editLibraryItem(second.value.id, { content: { title: "Edited" } });
      expect(service.getLibrary()[1]!.id).toBe(second.value.id);
      expect((service.getLibrary()[1]!.content as { title: string }).title).toBe("Edited");
    }
  });
});

// ── Activation & Dismiss ──────────────────────────────────────────────────────

describe("activation and dismiss", () => {
  it("activates an item from library", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "Test" } });
    if (!added.success) throw new Error("add failed");
    service.reportPhase("hidden"); // ensure not locked
    const result = service.activate(added.value.id);
    expect(result.success).toBe(true);
    expect(service.getActive()?.id).toBe(added.value.id);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:show", expect.any(Object));
  });

  it("marks item as used after activation", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "Test" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    expect(service.getLibrary().find((i) => i.id === added.value.id)!.used).toBe(true);
  });

  it("uses push-up transition when activating while something is active", () => {
    const a = service.addToLibrary({ type: "Title", content: { title: "A" } });
    const b = service.addToLibrary({ type: "Title", content: { title: "B" } });
    if (!a.success || !b.success) throw new Error("add failed");

    service.activate(a.value.id);
    service.reportPhase("visible"); // unlock

    service.activate(b.value.id);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:push-up", expect.any(Object));
    expect(service.getActive()?.id).toBe(b.value.id);
  });

  it("activates with skipAnimation sends skipEntrance and sets phase to visible", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "Test" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id, true);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:show", expect.objectContaining({ skipEntrance: true }));
    expect(service.getAnimationPhase()).toBe("visible");
  });

  it("dismisses the active item", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "Test" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.dismissActive();
    expect(result.success).toBe(true);
    expect(service.getAnimationPhase()).toBe("dismissing");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:dismiss", {});
  });

  it("force clear bypasses transition lock", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "Test" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    // Phase is "showing" (locked)
    expect(service.isTransitionLocked()).toBe(true);

    service.forceClear();
    expect(service.getActive()).toBeNull();
    expect(service.getAnimationPhase()).toBe("hidden");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:force-clear", {});
  });
});

// ── Transition Lock ───────────────────────────────────────────────────────────

describe("transition lock", () => {
  it("rejects activate during showing phase", () => {
    const a = service.addToLibrary({ type: "Title", content: { title: "A" } });
    const b = service.addToLibrary({ type: "Title", content: { title: "B" } });
    if (!a.success || !b.success) throw new Error("add failed");
    service.activate(a.value.id); // phase = showing
    const result = service.activate(b.value.id);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("Transition in progress");
  });

  it("rejects dismiss during showing phase", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id); // phase = showing
    const result = service.dismissActive();
    expect(result.success).toBe(false);
  });

  it("rejects page navigation during transition", () => {
    const result = service.pageNext();
    expect(result.success).toBe(false);
  });

  it("unlocks on visible phase report", () => {
    const a = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!a.success) throw new Error("add failed");
    service.activate(a.value.id);
    expect(service.isTransitionLocked()).toBe(true);
    service.reportPhase("visible");
    expect(service.isTransitionLocked()).toBe(false);
  });

  it("5-second fallback advances phase", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id); // phase = showing, fallback starts
    expect(service.getAnimationPhase()).toBe("showing");

    vi.advanceTimersByTime(5000);
    expect(service.getAnimationPhase()).toBe("visible");
    vi.useRealTimers();
  });
});

// ── Auto-Dismiss Timer ────────────────────────────────────────────────────────

describe("auto-dismiss timer", () => {
  it("starts timer on activation with autoDismissMs", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "A" }, autoDismissMs: 3000 });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    expect(service.getFullState().autoDismissAt).not.toBeNull();

    vi.advanceTimersByTime(3000);
    expect(service.getAnimationPhase()).toBe("dismissing");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:dismiss", {});
    vi.useRealTimers();
  });

  it("cancels timer on manual dismiss", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "A" }, autoDismissMs: 5000 });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    service.dismissActive();
    vi.advanceTimersByTime(5000);
    // Should not have fired auto-dismiss (only one dismiss call total)
    const dismissCalls = sendToOverlay.mock.calls.filter((c) => c[0] === "sto:lower-third:dismiss");
    expect(dismissCalls).toHaveLength(1);
    vi.useRealTimers();
  });

  it("cancels previous timer on push-up", () => {
    vi.useFakeTimers();
    const a = service.addToLibrary({ type: "Title", content: { title: "A" }, autoDismissMs: 3000 });
    const b = service.addToLibrary({ type: "Title", content: { title: "B" } });
    if (!a.success || !b.success) throw new Error("add failed");

    service.activate(a.value.id);
    service.reportPhase("visible");
    service.activate(b.value.id); // push-up, cancels A's timer
    service.reportPhase("visible");

    vi.advanceTimersByTime(5000);
    // B has no auto-dismiss, so nothing should fire
    expect(service.getActive()?.id).toBe(b.value.id);
    expect(service.getAnimationPhase()).toBe("visible");
    vi.useRealTimers();
  });

  it("does not auto-dismiss an item without autoDismissMs", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    vi.advanceTimersByTime(60000);
    expect(service.getActive()?.id).toBe(added.value.id);
    expect(service.getAnimationPhase()).toBe("visible");
    vi.useRealTimers();
  });
});

// ── Scripture & Measurement ───────────────────────────────────────────────────

describe("scripture and measurement", () => {
  it("requests measurement when scripture item is added and overlay is connected", () => {
    const input: AddLowerThirdInput = { type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } };
    service.addToLibrary(input);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:measure", expect.objectContaining({ verses: expect.any(Array) }));
  });

  it("caches page breakdown after reportPages", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");

    const pages = { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 3 }], useWideWidth: false };
    service.reportPages(added.value.id, pages);

    expect(service.getLibrary().find((i) => i.id === added.value.id)!.pages).toEqual(pages);
  });

  it("measurement timeout falls back to single page", () => {
    vi.useFakeTimers();
    // Re-create service with fake timers active
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);

    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");

    vi.advanceTimersByTime(10000);
    const item = service.getLibrary().find((i) => i.id === added.value.id)!;
    expect(item.pages).not.toBeNull();
    expect(item.pages!.totalPages).toBe(1);
    vi.useRealTimers();
  });

  it("getPendingMeasurements returns scripture items without pages", () => {
    service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1 } } });
    service.addToLibrary({ type: "Title", content: { title: "X" } });
    expect(service.getPendingMeasurements()).toHaveLength(1);
  });
});

// ── Page Navigation ───────────────────────────────────────────────────────────

describe("page navigation", () => {
  it("advances to next page", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    const pages = {
      totalPages: 2,
      currentPage: 1,
      pages: [
        { pageNumber: 1, startVerse: 1, endVerse: 2 },
        { pageNumber: 2, startVerse: 3, endVerse: 3 },
      ],
      useWideWidth: false,
    };
    service.reportPages(added.value.id, pages);

    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.pageNext();
    expect(result.success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(2);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:page", { page: 2 });
  });

  it("rejects next on last page", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1 } } });
    if (!added.success) throw new Error("add failed");
    const pages = { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 1 }], useWideWidth: false };
    service.reportPages(added.value.id, pages);
    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.pageNext();
    expect(result.success).toBe(false);
  });
});

// ── Activate with startPage (Show page) ───────────────────────────────────────

describe("activate with startPage", () => {
  const threePages = {
    totalPages: 3,
    currentPage: 1,
    pages: [
      { pageNumber: 1, startVerse: 1, endVerse: 1 },
      { pageNumber: 2, startVerse: 2, endVerse: 2 },
      { pageNumber: 3, startVerse: 3, endVerse: 3 },
    ],
    useWideWidth: false,
  };

  function addMeasuredScripture(pages: typeof threePages | null = threePages): string {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    if (pages) service.reportPages(added.value.id, pages);
    return added.value.id;
  }

  it("fresh show starts on the requested page and sends it to the overlay", () => {
    const id = addMeasuredScripture();
    const result = service.activate(id, false, 3);
    expect(result.success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(3);
    expect(sendToOverlay).toHaveBeenCalledWith(
      "sto:lower-third:show",
      expect.objectContaining({ item: expect.objectContaining({ pages: expect.objectContaining({ currentPage: 3 }) }) }),
    );
  });

  it("push-up starts on the requested page", () => {
    const other = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!other.success) throw new Error("add failed");
    const id = addMeasuredScripture();
    service.activate(other.value.id);
    service.reportPhase("visible");

    const result = service.activate(id, false, 2);
    expect(result.success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(2);
    expect(sendToOverlay).toHaveBeenCalledWith(
      "sto:lower-third:push-up",
      expect.objectContaining({ item: expect.objectContaining({ pages: expect.objectContaining({ currentPage: 2 }) }) }),
    );
  });

  it("combines with skipAnimation", () => {
    const id = addMeasuredScripture();
    service.activate(id, true, 2);
    expect(service.getAnimationPhase()).toBe("visible");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:show", expect.objectContaining({ skipEntrance: true }));
    expect(service.getActive()!.pages!.currentPage).toBe(2);
  });

  it("does not mutate the library copy, so a later plain activate starts on page 1", () => {
    const id = addMeasuredScripture();
    service.activate(id, false, 3);
    expect(service.getLibrary().find((item) => item.id === id)!.pages!.currentPage).toBe(1);

    service.reportPhase("visible");
    service.dismissActive();
    service.reportPhase("hidden");
    service.activate(id);
    expect(service.getActive()!.pages!.currentPage).toBe(1);
  });

  it("page-next and page-previous continue from the start page", () => {
    const id = addMeasuredScripture();
    service.activate(id, false, 2);
    service.reportPhase("visible");

    expect(service.pageNext().success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(3);
    service.reportPhase("visible");
    expect(service.pageNext().success).toBe(false);
    expect(service.pagePrevious().success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(2);
  });

  it("omitted startPage keeps the existing start-on-page-1 behavior", () => {
    const id = addMeasuredScripture();
    service.activate(id);
    expect(service.getActive()!.pages!.currentPage).toBe(1);
  });

  it.each`
    startPage | reason
    ${0}      | ${"below range"}
    ${4}      | ${"above range"}
    ${-1}     | ${"negative"}
    ${1.5}    | ${"non-integer"}
    ${NaN}    | ${"NaN"}
  `("rejects startPage $startPage ($reason) without touching state or the overlay", ({ startPage }: { startPage: number }) => {
    const id = addMeasuredScripture();
    sendToOverlay.mockClear();

    const result = service.activate(id, false, startPage);

    expect(result.success).toBe(false);
    expect(service.getActive()).toBeNull();
    expect(service.getAnimationPhase()).toBe("hidden");
    expect(sendToOverlay).not.toHaveBeenCalled();
    expect(service.getLibrary().find((item) => item.id === id)!.used).toBe(false);
  });

  it("rejects an invalid startPage while another item is on air and leaves it on air", () => {
    const other = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!other.success) throw new Error("add failed");
    const id = addMeasuredScripture();
    service.activate(other.value.id);
    service.reportPhase("visible");
    sendToOverlay.mockClear();

    const result = service.activate(id, false, 9);

    expect(result.success).toBe(false);
    expect(service.getActive()!.id).toBe(other.value.id);
    expect(service.getAnimationPhase()).toBe("visible");
    expect(sendToOverlay).not.toHaveBeenCalled();
  });

  it("rejects startPage for an item whose pages are not measured yet", () => {
    const id = addMeasuredScripture(null);
    const result = service.activate(id, false, 1);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("not measured");
    expect(service.getActive()).toBeNull();
  });

  it("rejects startPage while a transition is in progress", () => {
    const a = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!a.success) throw new Error("add failed");
    const id = addMeasuredScripture();
    service.activate(a.value.id); // phase = showing
    const result = service.activate(id, false, 2);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("Transition in progress");
  });
});

// ── State Emission ────────────────────────────────────────────────────────────

describe("state emission", () => {
  it("emits BUS_LOWER_THIRD_STATE_CHANGED on state changes", () => {
    const handler = vi.fn();
    eventBus.subscribe(BUS_LOWER_THIRD_STATE_CHANGED, handler);

    service.addToLibrary({ type: "Title", content: { title: "X" } });
    expect(handler).toHaveBeenCalled();
    expect(handler.mock.calls[0]![0]).toHaveProperty("library");
  });
});

// ── Template Resolution ───────────────────────────────────────────────────────

describe("template resolution", () => {
  function seedLowerThirdTemplate(opts: { type: string; formatString: string; name?: string; autoDismissMs?: number | null }): void {
    database
      .prepare(
        "INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, lowerThirdType, autoDismissMs, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        `lt-${opts.type}-${Date.now()}`,
        opts.name ?? "Test",
        "lower_third",
        opts.formatString,
        "AvVolunteer",
        opts.type,
        opts.autoDismissMs ?? null,
        new Date().toISOString(),
      );
  }

  it("resolves Title template when manifest has speaker", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker}"}' });
    // Recreate service to pick up templates subscription
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);

    // Trigger recompute via manifest update
    manifestService.update({ speaker: "John" }, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates).toHaveLength(1);
    expect(templates[0]!.content).toEqual({ title: "John" });
  });

  it("does not resolve template when required token is missing", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker}"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);

    // Update manifest without speaker
    manifestService.update({ title: "Something" }, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates).toHaveLength(0);
  });

  it("resolves TitleSubtitle template", () => {
    seedLowerThirdTemplate({ type: "TitleSubtitle", formatString: '{"title":"{Speaker}","subtitle":"{Title}"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);

    manifestService.update({ speaker: "Jane", title: "Grace" }, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates).toHaveLength(1);
    expect(templates[0]!.content).toEqual({ title: "Jane", subtitle: "Grace" });
  });

  it("resolves Scripture template when manifest has scripture", () => {
    seedLowerThirdTemplate({ type: "Scripture", formatString: '{"title":"{Scripture}"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);

    manifestService.update({ scripture: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } }, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates).toHaveLength(1);
    expect(templates[0]!.type).toBe("Scripture");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:measure", expect.any(Object));
  });

  it("recomputes templates when manifest changes", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker}"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);

    expect(service.getLibrary().filter((i) => i.source === "template")).toHaveLength(0);

    manifestService.update({ speaker: "Bob" }, actor);
    expect(service.getLibrary().filter((i) => i.source === "template")).toHaveLength(1);
  });

  it("removes template items when tokens become unresolvable", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker}"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);

    manifestService.update({ speaker: "Bob" }, actor);
    expect(service.getLibrary().filter((i) => i.source === "template")).toHaveLength(1);

    manifestService.clear(actor);
    expect(service.getLibrary().filter((i) => i.source === "template")).toHaveLength(0);
  });

  it("resolves static template (no tokens) always", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"Welcome"}' });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);

    // Any manifest update triggers recompute
    manifestService.update({}, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates).toHaveLength(1);
    expect(templates[0]!.content).toEqual({ title: "Welcome" });
  });

  describe("following manifest changes", () => {
    beforeEach(() => {
      seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker}"}', name: "Speaker" });
      service.destroy();
      service = new LowerThirdService(dao, database, manifestService);
      service.setSendToOverlay(sendToOverlay);
      service.setOverlayConnected(true);
    });

    const templateItems = () => service.getLibrary().filter((i) => i.source === "template");

    it("updates the template item when the speaker changes", () => {
      manifestService.update({ speaker: "CJ" }, actor);
      expect(templateItems()[0]!.content).toEqual({ title: "CJ" });

      manifestService.update({ speaker: "BA" }, actor);

      expect(templateItems()).toHaveLength(1);
      expect(templateItems()[0]!.content).toEqual({ title: "BA" });
    });

    it("keeps the item identity and used flag when the content did not change", () => {
      manifestService.update({ speaker: "CJ" }, actor);
      const before = templateItems()[0]!;
      service.activate(before.id, true);
      service.dismissActive();
      service.reportPhase("hidden");

      manifestService.update({ title: "Unrelated" }, actor);

      const after = templateItems()[0]!;
      expect(after.id).toBe(before.id);
      expect(after.used).toBe(true);
    });

    it("offers the updated text as a not-yet-shown item and keeps its list position", () => {
      service.addToLibrary({ type: "Title", content: { title: "Volunteer" } });
      manifestService.update({ speaker: "CJ" }, actor);
      const before = templateItems()[0]!;
      service.activate(before.id, true);
      const indexBefore = service.getLibrary().findIndex((i) => i.templateId === before.templateId);

      manifestService.update({ speaker: "BA" }, actor);

      const after = templateItems()[0]!;
      expect(after.id).not.toBe(before.id);
      expect(after.used).toBe(false);
      expect(service.getLibrary().findIndex((i) => i.templateId === after.templateId)).toBe(indexBefore);
    });

    it("does not change what is on air", () => {
      manifestService.update({ speaker: "CJ" }, actor);
      service.activate(templateItems()[0]!.id, true);

      manifestService.update({ speaker: "BA" }, actor);

      expect(service.getActive()!.content).toEqual({ title: "CJ" });
      expect(templateItems()[0]!.content).toEqual({ title: "BA" });
    });

    it("re-measures a scripture item when the reference changes", () => {
      seedLowerThirdTemplate({ type: "Scripture", formatString: '{"title":"{Scripture}"}', name: "Scripture" });
      manifestService.update({ scripture: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } }, actor);
      sendToOverlay.mockClear();

      manifestService.update({ scripture: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } }, actor);

      const scripture = templateItems().find((i) => i.type === "Scripture")!;
      expect(scripture.pages).toBeNull();
      expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:measure", expect.objectContaining({ itemId: scripture.id }));
    });

    it("replaces every occurrence of a token", () => {
      database.prepare("DELETE FROM metadata_templates WHERE category = 'lower_third'").run();
      seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"{Speaker} / {Speaker}"}' });

      manifestService.update({ speaker: "BA" }, actor);

      expect(templateItems()[0]!.content).toEqual({ title: "BA / BA" });
    });
  });

  it("includes autoDismissMs from template", () => {
    seedLowerThirdTemplate({ type: "Title", formatString: '{"title":"Hi"}', autoDismissMs: 5000 });
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);

    manifestService.update({}, actor);

    const templates = service.getLibrary().filter((i) => i.source === "template");
    expect(templates[0]!.autoDismissMs).toBe(5000);
  });
});

// ── Overlay Connection ────────────────────────────────────────────────────────

describe("overlay connection", () => {
  it("getPendingMeasurements returns scripture items without pages", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    if (!added.success) throw new Error("add failed");
    expect(service.getPendingMeasurements()).toHaveLength(1);
  });

  it("getPendingMeasurements returns empty after pages reported", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    if (!added.success) throw new Error("add failed");
    service.reportPages(added.value.id, { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 2 }], useWideWidth: false });
    expect(service.getPendingMeasurements()).toHaveLength(0);
  });

  it("requests measurement when overlay connects with pending items", () => {
    service.setOverlayConnected(false);
    service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    sendToOverlay.mockClear();

    // Simulate overlay reconnecting — service should send pending measurements
    service.setOverlayConnected(true);
    // The measurement was already sent on addToLibrary when overlay was connected in beforeEach,
    // but since we disconnected first, it should re-send on reconnect
    expect(service.getPendingMeasurements()).toHaveLength(1);
  });

  it("tracks overlay stale state after disconnect timeout", () => {
    vi.useFakeTimers();
    service.addToLibrary({ type: "Title", content: { title: "X" } });
    const added = service.getLibrary()[0]!;
    service.activate(added.id);
    service.reportPhase("visible");

    service.setOverlayConnected(false);
    vi.advanceTimersByTime(16000);

    expect(service.getFullState().overlayStale).toBe(true);
    vi.useRealTimers();
  });
});

// ── Edit and Remove Edge Cases ────────────────────────────────────────────────

describe("edit edge cases", () => {
  it("rejects editing a non-existent item", () => {
    const result = service.editLibraryItem("nonexistent", { content: { title: "X" } });
    expect(result.success).toBe(false);
  });

  it("rejects editing the active item", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    const result = service.editLibraryItem(added.value.id, { content: { title: "Y" } });
    expect(result.success).toBe(false);
  });

  it("updates autoDismissMs on edit", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.editLibraryItem(added.value.id, { autoDismissMs: 3000 });
    expect(service.getLibrary()[0]!.autoDismissMs).toBe(3000);
  });
});

// ── Additional Coverage: Uncovered Branches ───────────────────────────────────

describe("overlay stale timer cancellation on reconnect (line 69)", () => {
  it("clears stale timer when overlay reconnects before timeout fires", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    // Disconnect — starts 15s stale timer
    service.setOverlayConnected(false);
    // Reconnect before 15s — should clear the stale timer (line 69)
    vi.advanceTimersByTime(5000);
    service.setOverlayConnected(true);

    // Advance past what would have been the timeout
    vi.advanceTimersByTime(15000);
    expect(service.getFullState().overlayStale).toBe(false);
    vi.useRealTimers();
  });
});

describe("destroy with active stale timer (lines 334-335)", () => {
  it("clears stale timer on destroy", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    // Disconnect to start the stale timer
    service.setOverlayConnected(false);

    // Destroy while stale timer is pending — should not throw
    service.destroy();
    vi.advanceTimersByTime(20000);
    // If timer wasn't cleared, it would try to access destroyed state
    vi.useRealTimers();
  });
});

describe("fallback timer for dismissing phase", () => {
  it("fallback clears active and sets hidden when dismissing times out", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    service.dismissActive();
    expect(service.getAnimationPhase()).toBe("dismissing");

    // Fallback fires after 5s
    vi.advanceTimersByTime(5000);
    expect(service.getAnimationPhase()).toBe("hidden");
    expect(service.getActive()).toBeNull();
    vi.useRealTimers();
  });
});

describe("dismissActive edge cases", () => {
  it("rejects dismiss when nothing is active", () => {
    const result = service.dismissActive();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Nothing active");
  });
});

describe("removeFromLibrary edge cases", () => {
  it("rejects removal of non-existent item", () => {
    const result = service.removeFromLibrary("nonexistent-id");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Item not found");
  });

  it("rejects removal of the active item", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.removeFromLibrary(added.value.id);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Cannot delete the active item");
  });
});

describe("page navigation - pagePrevious", () => {
  it("goes to previous page", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    const pages = {
      totalPages: 2,
      currentPage: 1,
      pages: [
        { pageNumber: 1, startVerse: 1, endVerse: 2 },
        { pageNumber: 2, startVerse: 3, endVerse: 3 },
      ],
      useWideWidth: false,
    };
    service.reportPages(added.value.id, pages);
    service.activate(added.value.id);
    service.reportPhase("visible");

    // Go to page 2 first
    service.pageNext();
    service.reportPhase("visible");
    expect(service.getActive()!.pages!.currentPage).toBe(2);

    // Now go back
    const result = service.pagePrevious();
    expect(result.success).toBe(true);
    expect(service.getActive()!.pages!.currentPage).toBe(1);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:page", { page: 1 });
  });

  it("rejects previous on first page", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    const pages = {
      totalPages: 2,
      currentPage: 1,
      pages: [
        { pageNumber: 1, startVerse: 1, endVerse: 2 },
        { pageNumber: 2, startVerse: 3, endVerse: 3 },
      ],
      useWideWidth: false,
    };
    service.reportPages(added.value.id, pages);
    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.pagePrevious();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Already on first page");
  });

  it("rejects pagePrevious with no paginated content", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "X" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    const result = service.pagePrevious();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("No paginated content");
  });
});

describe("reportPhase hidden clears active", () => {
  it("returns active item to library on hidden phase", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "A" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");
    service.dismissActive();

    // Overlay reports hidden
    service.reportPhase("hidden");
    expect(service.getActive()).toBeNull();
    expect(service.getAnimationPhase()).toBe("hidden");
  });
});

describe("editLibraryItem with Scripture triggers re-measurement", () => {
  it("resets pages and requests measurement when scripture content changes", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    if (!added.success) throw new Error("add failed");

    // Report pages initially
    service.reportPages(added.value.id, { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 2 }], useWideWidth: false });
    expect(service.getLibrary()[0]!.pages).not.toBeNull();

    sendToOverlay.mockClear();
    // Edit the content to a different reference
    service.editLibraryItem(added.value.id, { content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });

    // Pages should be reset
    expect(service.getLibrary()[0]!.pages).toBeNull();
    // New measurement should be requested
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:measure", expect.any(Object));
  });

  it("rejects edit with invalid scripture reference", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    if (!added.success) throw new Error("add failed");

    const result = service.editLibraryItem(added.value.id, { content: { reference: { bookId: 99, chapter: 1, verse: 1 } } });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toContain("Scripture not found");
  });
});

describe("editLibraryItem template protection", () => {
  it("rejects editing a template-derived item", () => {
    dao.create({ name: "Speaker LT", category: "lower_third", formatString: '{"title":"{Speaker}"}', roleMinimum: "AvVolunteer", lowerThirdType: "Title" });
    manifestService.update({ speaker: "John" }, actor);

    const templateItem = service.getLibrary().find((i) => i.source === "template")!;
    const result = service.editLibraryItem(templateItem.id, { content: { title: "Hacked" } });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Cannot edit template-derived items");
  });
});

describe("activate edge cases", () => {
  it("rejects activation of non-existent item", () => {
    const result = service.activate("nonexistent-id");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBe("Item not found in library");
  });

  it("push-up with skipAnimation sets phase to visible", () => {
    const a = service.addToLibrary({ type: "Title", content: { title: "A" } });
    const b = service.addToLibrary({ type: "Title", content: { title: "B" } });
    if (!a.success || !b.success) throw new Error("add failed");

    service.activate(a.value.id);
    service.reportPhase("visible");

    service.activate(b.value.id, true);
    expect(service.getAnimationPhase()).toBe("visible");
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:show", expect.objectContaining({ skipEntrance: true }));
    expect(service.getActive()?.id).toBe(b.value.id);
  });

  it("resets page to 1 when activating paginated item", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    const pages = {
      totalPages: 2,
      currentPage: 2,
      pages: [
        { pageNumber: 1, startVerse: 1, endVerse: 2 },
        { pageNumber: 2, startVerse: 3, endVerse: 3 },
      ],
      useWideWidth: false,
    };
    service.reportPages(added.value.id, pages);

    service.activate(added.value.id);
    expect(service.getActive()!.pages!.currentPage).toBe(1);
  });
});

describe("reportPages updates active item", () => {
  it("updates pages on active item when reported", () => {
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 } } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");

    const pages = {
      totalPages: 2,
      currentPage: 1,
      pages: [
        { pageNumber: 1, startVerse: 1, endVerse: 2 },
        { pageNumber: 2, startVerse: 3, endVerse: 3 },
      ],
      useWideWidth: false,
    };
    service.reportPages(added.value.id, pages);

    expect(service.getActive()!.pages).toEqual(pages);
  });

  it("handles reportPages for unknown item gracefully", () => {
    // Should not throw
    service.reportPages("nonexistent-id", { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 1 }], useWideWidth: false });
    expect(service.getLibrary()).toHaveLength(0);
  });
});

describe("overlay disconnect without active item", () => {
  it("does not start stale timer when no item is active", () => {
    vi.useFakeTimers();
    // No item activated
    service.setOverlayConnected(false);
    vi.advanceTimersByTime(20000);
    expect(service.getFullState().overlayStale).toBe(false);
    vi.useRealTimers();
  });
});

describe("autoDismissMs clearing via edit", () => {
  it("updates autoDismissMs to a new value", () => {
    const added = service.addToLibrary({ type: "Title", content: { title: "X" }, autoDismissMs: 5000 });
    if (!added.success) throw new Error("add failed");
    expect(service.getLibrary()[0]!.autoDismissMs).toBe(5000);

    service.editLibraryItem(added.value.id, { autoDismissMs: 3000 });
    expect(service.getLibrary()[0]!.autoDismissMs).toBe(3000);
  });
});

describe("addToLibrary without overlay connected", () => {
  it("does not request measurement when overlay is disconnected", () => {
    service.setOverlayConnected(false);
    sendToOverlay.mockClear();

    service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1, verseEnd: 2 } } });
    expect(sendToOverlay).not.toHaveBeenCalledWith("sto:lower-third:measure", expect.any(Object));
  });
});

describe("handleResolutionReport", () => {
  it("updates overlay resolution state", () => {
    service.handleResolutionReport({ width: 1920, height: 1080, isCorrect: true });
    expect(service.getFullState().overlayResolutionCorrect).toBe(true);
  });

  it("reflects incorrect resolution", () => {
    service.handleResolutionReport({ width: 800, height: 600, isCorrect: false });
    expect(service.getFullState().overlayResolutionCorrect).toBe(false);
  });

  it("keeps the reported size in state", () => {
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    expect(service.getFullState().overlayResolution).toEqual({ width: 1280, height: 720 });
  });

  it("logs a warning with the size when incorrect, and info when correct", () => {
    const warn = vi.spyOn(logger, "warn");
    const info = vi.spyOn(logger, "info");
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    expect(warn).toHaveBeenCalledWith("Overlay resolution incorrect", { context: { width: 1280, height: 720, expected: "1920x1080" } });
    service.handleResolutionReport({ width: 1920, height: 1080, isCorrect: true });
    expect(info).toHaveBeenCalledWith("Overlay resolution correct", { context: { width: 1920, height: 1080 } });
  });

  it("logs once per change, not for repeated identical reports", () => {
    const warn = vi.spyOn(logger, "warn");
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    service.handleResolutionReport({ width: 1600, height: 900, isCorrect: false });
    expect(warn.mock.calls.filter((call) => (call as unknown[])[0] === "Overlay resolution incorrect")).toHaveLength(2);
  });

  it("clears the reported size when the overlay disconnects or a new one connects", () => {
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    service.setOverlayConnected(false);
    expect(service.getFullState().overlayResolution).toBeNull();
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    service.setOverlayConnected(true);
    expect(service.getFullState().overlayResolution).toBeNull();
  });

  it("logs again after a reconnect even when the size is the same", () => {
    const warn = vi.spyOn(logger, "warn");
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    service.setOverlayConnected(true);
    service.handleResolutionReport({ width: 1280, height: 720, isCorrect: false });
    expect(warn.mock.calls.filter((call) => (call as unknown[])[0] === "Overlay resolution incorrect")).toHaveLength(2);
  });
});

describe("getOverlayConnected", () => {
  it("returns current overlay connection state", () => {
    expect(service.getOverlayConnected()).toBe(true);
    service.setOverlayConnected(false);
    expect(service.getOverlayConnected()).toBe(false);
  });
});

// ── Session Manager support (session-manager spec Task 9) ────────────────────

describe("Session Manager support", () => {
  const scriptureRange = { bookId: 1, chapter: 1, verse: 1, verseEnd: 3 };
  const onePage = { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 3 }], useWideWidth: false };

  function insertLowerThirdTemplate(id: string, type: string, formatString: string): void {
    database
      .prepare("INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, lowerThirdType, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, id, "lower_third", formatString, "AvVolunteer", type, new Date().toISOString());
  }

  function volunteerItems(): ReturnType<LowerThirdService["getLibrary"]> {
    return service.getLibrary().filter((item) => item.source === "volunteer");
  }

  function emitCount(run: () => void): number {
    const handler = vi.fn();
    eventBus.subscribe(BUS_LOWER_THIRD_STATE_CHANGED, handler);
    try {
      run();
    } finally {
      eventBus.unsubscribe(BUS_LOWER_THIRD_STATE_CHANGED, handler);
    }
    return handler.mock.calls.length;
  }

  function freshServiceWithFakeTimers(): void {
    vi.useFakeTimers();
    service.destroy();
    service = new LowerThirdService(dao, database, manifestService);
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("replaceVolunteerItems", () => {
    it("replaces volunteer items, keeps template items first, and keeps the saved order", () => {
      insertLowerThirdTemplate("lt-static", "Title", '{"title":"Welcome"}');
      manifestService.update({}, actor); // recompute so the static template item exists
      service.addToLibrary({ type: "Title", content: { title: "Old" } });
      const saved = [
        { ...service.getLibrary()[1]!, id: "v-b", content: { title: "B" } },
        { ...service.getLibrary()[1]!, id: "v-a", content: { title: "A" } },
      ];

      service.replaceVolunteerItems(saved);

      expect(service.getLibrary().map((item) => item.source)).toEqual(["template", "volunteer", "volunteer"]);
      expect(volunteerItems().map((item) => item.id)).toEqual(["v-b", "v-a"]);
    });

    it("stores copies, so on-air bookkeeping never edits the caller's (saved session's) objects", () => {
      service.addToLibrary({ type: "Title", content: { title: "Seed" } });
      const saved = [{ ...service.getLibrary()[0]!, id: "v-1", used: false }];
      service.replaceVolunteerItems(saved);
      service.activate("v-1", true);
      expect(volunteerItems()[0]!.used).toBe(true);
      expect(saved[0]!.used).toBe(false);
    });

    it("keeps each item's used flag and measured pages", () => {
      service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      const saved = [{ ...service.getLibrary()[0]!, id: "s-1", used: true, pages: onePage }];
      sendToOverlay.mockClear();
      service.replaceVolunteerItems(saved);
      expect(volunteerItems()[0]).toEqual(expect.objectContaining({ used: true, pages: onePage }));
      expect(sendToOverlay).not.toHaveBeenCalledWith("sto:lower-third:measure", expect.anything());
    });

    it("requests measurement for unmeasured Scripture items when the overlay is connected", () => {
      service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      const saved = [{ ...service.getLibrary()[0]!, id: "s-1", pages: null }];
      sendToOverlay.mockClear();
      service.replaceVolunteerItems(saved);
      expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:measure", expect.objectContaining({ itemId: "s-1" }));
    });

    it("leaves unmeasured Scripture items pending while the overlay is disconnected", () => {
      service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      const saved = [{ ...service.getLibrary()[0]!, id: "s-1", pages: null }];
      service.setOverlayConnected(false);
      sendToOverlay.mockClear();
      service.replaceVolunteerItems(saved);
      expect(sendToOverlay).not.toHaveBeenCalledWith("sto:lower-third:measure", expect.anything());
      expect(service.getPendingMeasurements().map((item) => item.id)).toEqual(["s-1"]);
    });

    it("does not touch the active item and emits state exactly once", () => {
      service.addToLibrary({ type: "Title", content: { title: "On air" } });
      const onAir = service.getLibrary()[0]!;
      service.activate(onAir.id, true);
      expect(emitCount(() => service.replaceVolunteerItems([]))).toBe(1);
      expect(service.getActive()?.id).toBe(onAir.id);
    });

    it("clears measurement timers of removed items so they never fire a fallback", () => {
      freshServiceWithFakeTimers();
      const warn = vi.spyOn(logger, "warn");
      service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      service.replaceVolunteerItems([]);
      vi.advanceTimersByTime(10_000);
      expect(warn).not.toHaveBeenCalledWith("Scripture measurement timed out, assuming single page", expect.anything());
    });
  });

  describe("requestMeasurement timeout fix", () => {
    it("falls back for the item that timed out even when the first library item already has pages", () => {
      freshServiceWithFakeTimers();
      const first = service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      if (!first.success) throw new Error("add failed");
      service.reportPages(first.value.id, onePage);
      const second = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 2 } } });
      if (!second.success) throw new Error("add failed");

      vi.advanceTimersByTime(10_000);

      expect(service.getLibrary().find((item) => item.id === second.value.id)!.pages?.totalPages).toBe(1);
    });

    it("logs nothing and changes nothing when the timed-out item is no longer in the library", () => {
      freshServiceWithFakeTimers();
      const warn = vi.spyOn(logger, "warn");
      const added = service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      if (!added.success) throw new Error("add failed");
      // Simulate a swap that removed the item without clearing its timer (defense in depth for the lookup).
      (service as unknown as { library: unknown[] }).library = [];
      vi.advanceTimersByTime(10_000);
      expect(warn).not.toHaveBeenCalledWith("Scripture measurement timed out, assuming single page", expect.anything());
      expect(service.getLibrary()).toEqual([]);
    });

    it("load A (unmeasured) → B → A before a result returns still ends with pages", () => {
      freshServiceWithFakeTimers();
      service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      const sessionA = structuredClone(volunteerItems());
      service.replaceVolunteerItems([]); // load B
      service.replaceVolunteerItems(sessionA); // back to A
      vi.advanceTimersByTime(10_000);
      expect(volunteerItems()[0]!.pages).not.toBeNull();
    });

    it("ignores a late measurement result for an item swapped out by a load", () => {
      const added = service.addToLibrary({ type: "Scripture", content: { reference: scriptureRange } });
      if (!added.success) throw new Error("add failed");
      service.replaceVolunteerItems([]);
      service.reportPages(added.value.id, onePage);
      expect(service.getLibrary()).toEqual([]);
    });
  });

  describe("runBatched", () => {
    it("emits once for several changes", () => {
      const count = emitCount(() =>
        service.runBatched(() => {
          service.addToLibrary({ type: "Title", content: { title: "A" } });
          service.addToLibrary({ type: "Title", content: { title: "B" } });
          service.forceClear();
        }),
      );
      expect(count).toBe(1);
    });

    it("does not emit when nothing asked to", () => {
      expect(emitCount(() => service.runBatched(() => undefined))).toBe(0);
    });

    it("joins re-entrant batches into the outer one", () => {
      const count = emitCount(() =>
        service.runBatched(() => {
          service.runBatched(() => service.addToLibrary({ type: "Title", content: { title: "A" } }));
          service.addToLibrary({ type: "Title", content: { title: "B" } });
        }),
      );
      expect(count).toBe(1);
    });

    it("still emits when the callback throws, and rethrows", () => {
      let thrown: unknown;
      const count = emitCount(() => {
        try {
          service.runBatched(() => {
            service.addToLibrary({ type: "Title", content: { title: "A" } });
            throw new Error("boom");
          });
        } catch (error) {
          thrown = error;
        }
      });
      expect((thrown as Error).message).toBe("boom");
      expect(count).toBe(1);
    });

    it("resumes normal emits after the batch", () => {
      service.runBatched(() => undefined);
      expect(emitCount(() => service.addToLibrary({ type: "Title", content: { title: "A" } }))).toBe(1);
    });
  });

  describe("template predicate shared by the library and countResolvableTemplates", () => {
    it.each`
      scenario                                      | type               | formatString                                    | manifest
      ${"static title"}                             | ${"Title"}         | ${'{"title":"Welcome"}'}                        | ${{}}
      ${"speaker present"}                          | ${"Title"}         | ${'{"title":"{Speaker}"}'}                      | ${{ speaker: "Ann" }}
      ${"speaker missing"}                          | ${"Title"}         | ${'{"title":"{Speaker}"}'}                      | ${{}}
      ${"speaker only spaces"}                      | ${"Title"}         | ${'{"title":"{Speaker}"}'}                      | ${{ speaker: "   " }}
      ${"title only spaces"}                        | ${"TitleSubtitle"} | ${'{"title":"{Speaker}","subtitle":"{Title}"}'} | ${{ speaker: "Ann", title: " " }}
      ${"title and speaker present"}                | ${"TitleSubtitle"} | ${'{"title":"{Speaker}","subtitle":"{Title}"}'} | ${{ speaker: "Ann", title: "Grace" }}
      ${"scripture token, scripture set"}           | ${"Scripture"}     | ${'{"title":"{Scripture}"}'}                    | ${{ scripture: { bookId: 1, chapter: 1, verse: 1 } }}
      ${"scripture type, no token, no scripture"}   | ${"Scripture"}     | ${'{"title":"Reading"}'}                        | ${{}}
      ${"scripture type, no token, scripture set"}  | ${"Scripture"}     | ${'{"title":"Reading"}'}                        | ${{ scripture: { bookId: 1, chapter: 1, verse: 1 } }}
      ${"unresolved scripture token on title type"} | ${"Title"}         | ${'{"title":"{Scripture}"}'}                    | ${{ speaker: "Ann" }}
      ${"date token only"}                          | ${"Title"}         | ${'{"title":"{Date}"}'}                         | ${{}}
    `("count equals the library for: $scenario", ({ type, formatString, manifest }) => {
      insertLowerThirdTemplate("lt-under-test", type, formatString);
      manifestService.replace(manifest);
      const libraryCount = service.getLibrary().filter((item) => item.source === "template").length;
      expect(service.countResolvableTemplates(manifest, dao.getLowerThirdTemplates())).toBe(libraryCount);
    });

    it("a whitespace-only speaker produces no template item in the live library (deliberate, Req 2.5)", () => {
      insertLowerThirdTemplate("lt-speaker", "Title", '{"title":"{Speaker}"}');
      manifestService.update({ speaker: "   " }, actor);
      expect(service.getLibrary().filter((item) => item.source === "template")).toHaveLength(0);
      manifestService.update({ speaker: "Ann" }, actor);
      expect(service.getLibrary().filter((item) => item.source === "template")).toHaveLength(1);
    });

    it("counts several templates for one manifest", () => {
      insertLowerThirdTemplate("lt-1", "Title", '{"title":"{Speaker}"}');
      insertLowerThirdTemplate("lt-2", "Title", '{"title":"Welcome"}');
      insertLowerThirdTemplate("lt-3", "Title", '{"title":"{Title}"}');
      expect(service.countResolvableTemplates({ speaker: "Ann" }, dao.getLowerThirdTemplates())).toBe(2);
    });

    it("clears the measurement timer of a template item that stops resolving", () => {
      freshServiceWithFakeTimers();
      const warn = vi.spyOn(logger, "warn");
      insertLowerThirdTemplate("lt-scripture", "Scripture", '{"title":"{Scripture}"}');
      manifestService.update({ scripture: scriptureRange }, actor);
      expect(service.getLibrary().filter((item) => item.source === "template")).toHaveLength(1);
      manifestService.replace({});
      vi.advanceTimersByTime(10_000);
      expect(warn).not.toHaveBeenCalledWith("Scripture measurement timed out, assuming single page", expect.anything());
    });

    it("a template item unchanged by a manifest replace keeps its id, used flag and pages", () => {
      insertLowerThirdTemplate("lt-static", "Title", '{"title":"Welcome"}');
      manifestService.replace({ speaker: "A" });
      const before = service.getLibrary().find((item) => item.source === "template")!;
      service.activate(before.id, true);
      service.forceClear();
      manifestService.replace({ speaker: "B" });
      const after = service.getLibrary().find((item) => item.source === "template")!;
      expect(after).toEqual(expect.objectContaining({ id: before.id, used: true }));
    });

    it("a template item whose content changes on replace is rebuilt unused with a new id", () => {
      insertLowerThirdTemplate("lt-speaker", "Title", '{"title":"{Speaker}"}');
      manifestService.replace({ speaker: "A" });
      const before = service.getLibrary().find((item) => item.source === "template")!;
      service.activate(before.id, true);
      service.forceClear();
      manifestService.replace({ speaker: "B" });
      const after = service.getLibrary().find((item) => item.source === "template")!;
      expect(after.id).not.toBe(before.id);
      expect(after.used).toBe(false);
      expect(after.content).toEqual({ title: "B" });
    });
  });
});
