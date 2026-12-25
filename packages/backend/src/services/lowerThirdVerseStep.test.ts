import BetterSqlite3 from "better-sqlite3";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Database } from "better-sqlite3";
import type { LowerThirdItem, PageBreakdown, ScriptureReference } from "@invisible-av-booth/shared";
import { LowerThirdService, VERSE_STEP_MEASURE_TIMEOUT_MS } from "./lowerThirdService.js";
import { MetadataTemplateDao } from "../dao/metadataTemplateDao.js";
import { SessionManifestService } from "./sessionManifestService.js";
import { ScriptureNavigator } from "./scriptureNavigator.js";
import { eventBus } from "../eventBus/eventBus.js";
import { logger } from "../logger.js";
import { applySchema } from "../database/schema.js";

// Verse Stepping (lower-thirds spec Req 4.16-4.27). A small hand-made Bible with every boundary the
// feature must cross: chapter ends, a book end, a Psalm title (verse 0), and both ends of the Bible.
const GENESIS = 1;
const EXODUS = 2;
const PSALMS = 19;
const JOHN = 43;
const REVELATION = 66;

const VERSES: Array<[number, number, number, string]> = [
  [GENESIS, 1, 1, "In the beginning God created the heaven and the earth."],
  [GENESIS, 1, 2, "And the earth was without form, and void."],
  [GENESIS, 1, 3, "And God said, Let there be light: and there was light."],
  [GENESIS, 50, 26, "So Joseph died, being an hundred and ten years old."],
  [EXODUS, 1, 1, "Now these are the names of the children of Israel."],
  [PSALMS, 2, 12, "Kiss the Son, lest he be angry."],
  [PSALMS, 3, 0, "A Psalm of David, when he fled from Absalom his son."],
  [PSALMS, 3, 1, "LORD, how are they increased that trouble me!"],
  [PSALMS, 3, 2, "Many there be which say of my soul, There is no help for him in God."],
  [JOHN, 2, 25, "And needed not that any should testify of man."],
  [JOHN, 3, 1, "There was a man of the Pharisees, named Nicodemus."],
  [JOHN, 3, 2, "The same came to Jesus by night."],
  [JOHN, 3, 3, "Jesus answered and said unto him, Verily, verily, I say unto thee."],
  [JOHN, 3, 4, "Nicodemus saith unto him, How can a man be born when he is old?"],
  [JOHN, 3, 5, "Jesus answered, Verily, verily, I say unto thee."],
  [JOHN, 3, 16, "For God so loved the world, that he gave his only begotten Son. ".repeat(3)],
  [JOHN, 3, 17, "For God sent not his Son into the world to condemn the world."],
  [REVELATION, 22, 21, "The grace of our Lord Jesus Christ be with you all. Amen."],
];

let database: Database;
let service: LowerThirdService;
let sendToOverlay: ReturnType<typeof vi.fn<(event: string, data?: unknown) => void>>;

function createDatabase(): Database {
  const created = new BetterSqlite3(":memory:");
  applySchema(created);
  created
    .prepare("INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, createdAt) VALUES (?, ?, ?, ?, ?, ?)")
    .run("t1", "Default", "title", "{Date} – {Speaker}", "AvVolunteer", new Date().toISOString());
  const insert = created.prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)");
  for (const row of VERSES) insert.run(...row);
  return created;
}

beforeEach(() => {
  database = createDatabase();
  const dao = new MetadataTemplateDao(database);
  const manifestService = new SessionManifestService(database, () => ({ livestream: false, recording: false }));
  service = new LowerThirdService(dao, database, manifestService);
  sendToOverlay = vi.fn<(event: string, data?: unknown) => void>();
  service.setSendToOverlay(sendToOverlay);
  service.setOverlayConnected(true);
});

afterEach(() => {
  service.destroy();
  eventBus.removeAllListeners();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Page breakdown with one verse per page for verses start..end. */
function onePerPage(start: number, end: number): PageBreakdown {
  const pages = [];
  for (let verse = start; verse <= end; verse++) pages.push({ pageNumber: verse - start + 1, startVerse: verse, endVerse: verse });
  return { totalPages: pages.length, currentPage: 1, pages, useWideWidth: false };
}

/** Add, measure, show and settle a scripture item so stepping can start from a quiet `visible` phase. */
function showScripture(reference: ScriptureReference, pages: PageBreakdown, startPage?: number): string {
  const added = service.addToLibrary({ type: "Scripture", content: { reference } });
  if (!added.success) throw new Error("add failed");
  service.reportPages(added.value.id, pages);
  const activated = service.activate(added.value.id, false, startPage);
  if (!activated.success) throw new Error(activated.error);
  service.reportPhase("visible");
  sendToOverlay.mockClear();
  return added.value.id;
}

function lastCall(event: string): unknown {
  const calls = sendToOverlay.mock.calls.filter((call) => call[0] === event);
  return calls[calls.length - 1]?.[1];
}

/** Step and answer the overlay's measurement request, then settle the animation. Returns the pushed item. */
function stepAndSettle(direction: "previous" | "next", useWideWidth = false): LowerThirdItem {
  const result = service.stepVerse(direction);
  if (!result.success) throw new Error(result.error);
  const measure = lastCall("sto:lower-third:measure") as { itemId: string } | undefined;
  if (measure) service.reportPages(measure.itemId, { totalPages: 1, currentPage: 1, pages: [], useWideWidth });
  const pushed = (lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item;
  service.reportPhase("visible");
  sendToOverlay.mockClear();
  return pushed;
}

function targets(): { previous: unknown; next: unknown } {
  const step = service.getFullState().verseStep;
  return { previous: step?.previous ?? null, next: step?.next ?? null };
}

describe("which steps are offered (Req 4.17)", () => {
  const johnThreeSixteen = { bookId: JOHN, chapter: 3, verse: 16 };
  const johnThreeOneToFive = { bookId: JOHN, chapter: 3, verse: 1, verseEnd: 5 };
  const threePages: PageBreakdown = {
    totalPages: 3,
    currentPage: 1,
    pages: [
      { pageNumber: 1, startVerse: 1, endVerse: 2 },
      { pageNumber: 2, startVerse: 3, endVerse: 4 },
      { pageNumber: 3, startVerse: 5, endVerse: 5 },
    ],
    useWideWidth: false,
  };

  it.each`
    scenario                  | reference             | startPage    | previousOffered | nextOffered
    ${"single page"}          | ${johnThreeSixteen}   | ${undefined} | ${true}         | ${true}
    ${"first of three pages"} | ${johnThreeOneToFive} | ${1}         | ${true}         | ${false}
    ${"middle page"}          | ${johnThreeOneToFive} | ${2}         | ${false}        | ${false}
    ${"last of three pages"}  | ${johnThreeOneToFive} | ${3}         | ${false}        | ${true}
  `("$scenario: previous=$previousOffered next=$nextOffered", ({ reference, startPage, previousOffered, nextOffered }) => {
    const pages = reference === johnThreeSixteen ? onePerPage(16, 16) : threePages;
    showScripture(reference, pages, startPage);
    expect(targets().previous !== null).toBe(previousOffered);
    expect(targets().next !== null).toBe(nextOffered);
  });

  it("offers nothing when nothing is active, or the active item is not scripture", () => {
    expect(service.getFullState().verseStep).toBeNull();
    const added = service.addToLibrary({ type: "Title", content: { title: "Welcome" } });
    if (!added.success) throw new Error("add failed");
    service.activate(added.value.id);
    service.reportPhase("visible");
    expect(service.getFullState().verseStep).toBeNull();
    expect(service.stepVerse("previous")).toEqual({ success: false, error: "No scripture is active" });
  });

  it("rejects a step the position does not offer (middle page) and sends nothing", () => {
    showScripture(johnThreeOneToFive, threePages, 2);
    const result = service.stepVerse("next");
    expect(result.success).toBe(false);
    expect(sendToOverlay).not.toHaveBeenCalled();
    expect(service.isTransitionLocked()).toBe(false);
  });
});

describe("stepping out", () => {
  it("measures the neighbor, then pushes a one-verse item with its own reference and a distinct id", () => {
    const itemId = showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));

    expect(service.stepVerse("next").success).toBe(true);
    const measure = lastCall("sto:lower-third:measure") as { itemId: string; verses: unknown[]; reference: string };
    expect(measure.itemId).not.toBe(itemId);
    expect(measure.itemId.startsWith(`${itemId}:step:`)).toBe(true);
    expect(measure.verses).toEqual([{ verseNumber: 17, text: "For God sent not his Son into the world to condemn the world." }]);
    // Nothing is pushed until the overlay answers.
    expect(sendToOverlay.mock.calls.some((call) => call[0] === "sto:lower-third:push-up")).toBe(false);

    service.reportPages(measure.itemId, { totalPages: 1, currentPage: 1, pages: [], useWideWidth: true });
    const pushed = (lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item;
    expect(pushed.id).toBe(measure.itemId);
    expect(pushed.content).toMatchObject({ formattedReference: "John 3:17", reference: { bookId: JOHN, chapter: 3, verse: 17 } });
    expect(pushed.pages).toEqual({ totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 17, endVerse: 17 }], useWideWidth: true });
  });

  it("keeps the planned item and its pages untouched while an Extra Verse is on air (Req 4.15, property 14)", () => {
    const itemId = showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    const before = JSON.stringify(service.getLibrary().find((item) => item.id === itemId));
    stepAndSettle("next");

    expect(service.getActive()!.id).toBe(itemId);
    expect(service.getActive()!.pages).toEqual(onePerPage(16, 16));
    expect(JSON.stringify(service.getLibrary().find((item) => item.id === itemId))).toBe(before);
    expect(service.getFullState().verseStep!.outside).toMatchObject({ side: "after", steps: 1, formattedReference: "John 3:17" });
  });

  it("holds the transition lock while measuring, rejecting activate, dismiss, paging and a second step", () => {
    const itemId = showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    service.stepVerse("next");

    expect(service.isTransitionLocked()).toBe(true);
    expect(service.getFullState().transitionLocked).toBe(true);
    expect(service.activate(itemId).success).toBe(false);
    expect(service.dismissActive().success).toBe(false);
    expect(service.pageNext().success).toBe(false);
    expect(service.stepVerse("previous")).toEqual({ success: false, error: "Transition in progress" });
  });

  it("falls back to a narrow single page when the overlay does not answer in time, and warns", () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(logger, "warn");
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    service.stepVerse("next");

    vi.advanceTimersByTime(VERSE_STEP_MEASURE_TIMEOUT_MS);

    const pushed = (lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item;
    expect(pushed.pages!.useWideWidth).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("measurement timed out"), expect.anything());
  });

  it("does not wait for a measurement when the overlay is offline", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    service.setOverlayConnected(false);
    sendToOverlay.mockClear();

    service.stepVerse("next");

    expect(sendToOverlay.mock.calls.some((call) => call[0] === "sto:lower-third:measure")).toBe(false);
    expect((lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item.content).toMatchObject({ formattedReference: "John 3:17" });
  });

  it("ignores a late measurement result after the step was cancelled and never touches the planned pages", () => {
    const itemId = showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    service.stepVerse("next");
    const measure = lastCall("sto:lower-third:measure") as { itemId: string };
    service.forceClear();
    sendToOverlay.mockClear();

    service.reportPages(measure.itemId, { totalPages: 1, currentPage: 1, pages: [], useWideWidth: true });

    expect(sendToOverlay).not.toHaveBeenCalled();
    expect(service.getLibrary().find((item) => item.id === itemId)!.pages).toEqual(onePerPage(16, 16));
  });
});

describe("cancelling a pending step", () => {
  it("Force Clear cancels it: nothing is pushed over the cleared screen, even when the timeout fires", () => {
    vi.useFakeTimers();
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    service.stepVerse("next");
    service.forceClear();
    sendToOverlay.mockClear();

    vi.advanceTimersByTime(VERSE_STEP_MEASURE_TIMEOUT_MS * 2);

    expect(sendToOverlay).not.toHaveBeenCalled();
    expect(service.isTransitionLocked()).toBe(false);
    expect(service.getFullState().verseStep).toBeNull();
  });

  it("the auto-dismiss timer firing mid-measurement cancels it so the dismissal is not pushed over", () => {
    vi.useFakeTimers();
    const added = service.addToLibrary({ type: "Scripture", content: { reference: { bookId: JOHN, chapter: 3, verse: 16 } }, autoDismissMs: 500 });
    if (!added.success) throw new Error("add failed");
    service.reportPages(added.value.id, onePerPage(16, 16));
    service.activate(added.value.id);
    service.reportPhase("visible");
    service.stepVerse("next");
    sendToOverlay.mockClear();

    vi.advanceTimersByTime(500);
    vi.advanceTimersByTime(VERSE_STEP_MEASURE_TIMEOUT_MS);

    expect(sendToOverlay.mock.calls.some((call) => call[0] === "sto:lower-third:push-up")).toBe(false);
    expect(sendToOverlay).toHaveBeenCalledWith("sto:lower-third:dismiss", {});
  });

  it("the overlay reporting hidden clears the Extra Verse", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    stepAndSettle("next");
    service.dismissActive();
    service.reportPhase("hidden");
    expect(service.getFullState().verseStep).toBeNull();
    expect(service.getActive()).toBeNull();
  });
});

describe("chaining out and back (Req 4.17)", () => {
  it("side 'after': out, further out, back, back, then returns to the planned last page", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 1, verseEnd: 3 }, onePerPage(1, 3), 3);

    stepAndSettle("next");
    expect(service.getFullState().verseStep!.outside).toMatchObject({ side: "after", steps: 1 });

    // Verse 4 then 5 (steps 2): "next" continues outward.
    const further = stepAndSettle("next");
    expect(further.content).toMatchObject({ formattedReference: "John 3:5" });
    expect(service.getFullState().verseStep!.outside).toMatchObject({ steps: 2 });

    // One back: verse 4 again.
    expect(stepAndSettle("previous").content).toMatchObject({ formattedReference: "John 3:4" });
    expect(service.getFullState().verseStep!.outside).toMatchObject({ steps: 1 });

    // Back at steps 1 is a RETURN: the planned item at its last page, no measurement.
    expect(service.stepVerse("previous").success).toBe(true);
    expect(sendToOverlay.mock.calls.some((call) => call[0] === "sto:lower-third:measure")).toBe(false);
    const returned = (lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item;
    expect(returned.id).toBe(service.getActive()!.id);
    expect(returned.pages!.currentPage).toBe(3);
    expect(service.getFullState().verseStep!.outside).toBeNull();
  });

  it("side 'before': out, then 'next' at steps 1 returns to the planned FIRST page", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 3, verseEnd: 5 }, onePerPage(3, 5), 1);
    expect(stepAndSettle("previous").content).toMatchObject({ formattedReference: "John 3:2" });
    expect(stepAndSettle("previous").content).toMatchObject({ formattedReference: "John 3:1" });
    expect(stepAndSettle("next").content).toMatchObject({ formattedReference: "John 3:2" });

    service.stepVerse("next");
    const returned = (lastCall("sto:lower-third:push-up") as { item: LowerThirdItem }).item;
    expect(returned.pages!.currentPage).toBe(1);
    expect(returned.content).toMatchObject({ formattedReference: "John 3:3-5" });
  });

  it("re-activating the item starts on its planned page, not on a leftover Extra Verse (Req 4.27)", () => {
    const itemId = showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    stepAndSettle("next");
    service.forceClear();
    service.activate(itemId);
    expect(service.getFullState().verseStep!.outside).toBeNull();
    expect(service.getActive()!.pages!.currentPage).toBe(1);
  });
});

describe("paging while outside the range (Req 4.20)", () => {
  it("rejects page-next and page-previous with a clear message and changes nothing", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 1, verseEnd: 3 }, onePerPage(1, 3), 3);
    stepAndSettle("next");
    const expected = { success: false, error: "Return to the planned verses first" };
    expect(service.pageNext()).toEqual(expected);
    expect(service.pagePrevious()).toEqual(expected);
    expect(sendToOverlay).not.toHaveBeenCalled();
  });
});

describe("neighbors across boundaries (Req 4.18, 5.32)", () => {
  it.each`
    scenario                   | reference                                      | direction     | expectedReference     | crossesChapter | crossesBook
    ${"within a chapter"}      | ${{ bookId: JOHN, chapter: 3, verse: 16 }}     | ${"next"}     | ${"John 3:17"}        | ${false}       | ${false}
    ${"back across a chapter"} | ${{ bookId: JOHN, chapter: 3, verse: 1 }}      | ${"previous"} | ${"John 2:25"}        | ${true}        | ${false}
    ${"forward across a book"} | ${{ bookId: GENESIS, chapter: 50, verse: 26 }} | ${"next"}     | ${"Exodus 1:1"}       | ${true}        | ${true}
    ${"back to a Psalm title"} | ${{ bookId: PSALMS, chapter: 3, verse: 1 }}    | ${"previous"} | ${"Psalms 3 (title)"} | ${false}       | ${false}
  `("$scenario", ({ reference, direction, expectedReference, crossesChapter, crossesBook }) => {
    showScripture(reference, onePerPage(reference.verse, reference.verse));
    const target = (direction === "next" ? targets().next : targets().previous) as { kind: string; crossesChapter: boolean; crossesBook: boolean };
    expect(target).toMatchObject({ kind: "verse", crossesChapter, crossesBook });
    expect(stepAndSettle(direction).content).toMatchObject({ formattedReference: expectedReference });
  });

  it("steps back from a Psalm title into the previous chapter", () => {
    showScripture({ bookId: PSALMS, chapter: 3, verse: 1 }, onePerPage(1, 1));
    stepAndSettle("previous");
    expect(stepAndSettle("previous").content).toMatchObject({ formattedReference: "Psalms 2:12" });
    expect((service.getFullState().verseStep!.outside as { steps: number }).steps).toBe(2);
  });

  it("offers no previous step at Genesis 1:1 and no next step at Revelation 22:21, and rejects the command", () => {
    showScripture({ bookId: GENESIS, chapter: 1, verse: 1 }, onePerPage(1, 1));
    expect(targets().previous).toBeNull();
    expect(targets().next).not.toBeNull();
    expect(service.stepVerse("previous")).toEqual({ success: false, error: "No earlier verse to show" });

    service.forceClear();
    showScripture({ bookId: REVELATION, chapter: 22, verse: 21 }, onePerPage(21, 21));
    expect(targets().next).toBeNull();
    expect(service.stepVerse("next")).toEqual({ success: false, error: "No later verse to show" });
  });
});

describe("step targets (Req 4.23)", () => {
  it("caps the hint text so the payload stays small", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 17 }, onePerPage(17, 17));
    const previous = targets().previous as { hintText: string };
    expect(previous.hintText.length).toBe(100);
  });

  it("the return target names the planned page it goes back to, with its first words", () => {
    showScripture(
      { bookId: JOHN, chapter: 3, verse: 1, verseEnd: 3 },
      {
        totalPages: 2,
        currentPage: 1,
        pages: [
          { pageNumber: 1, startVerse: 1, endVerse: 2 },
          { pageNumber: 2, startVerse: 3, endVerse: 3 },
        ],
        useWideWidth: false,
      },
      1,
    );
    stepAndSettle("previous");
    expect(targets().next).toMatchObject({
      kind: "return",
      reference: { bookId: JOHN, chapter: 3, verse: 1, verseEnd: 2 },
      hintText: "There was a man of the Pharisees, named Nicodemus.",
      // Coming back from John 2:25 into John 3 is a chapter jump the volunteer should see.
      crossesChapter: true,
    });
  });

  it("recomputes targets only when their inputs change (they cost database lookups)", () => {
    const navigator = new ScriptureNavigator(database);
    const before = vi.spyOn(navigator, "getVerseBefore");
    const after = vi.spyOn(navigator, "getVerseAfter");
    service = new LowerThirdService(
      new MetadataTemplateDao(database),
      database,
      new SessionManifestService(database, () => ({ livestream: false, recording: false })),
      navigator,
    );
    service.setSendToOverlay(sendToOverlay);
    service.setOverlayConnected(true);
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    before.mockClear();
    after.mockClear();

    service.getFullState();
    service.getFullState();
    service.getFullState();

    expect(before.mock.calls.length + after.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("overlay reconnect (Req 4.25)", () => {
  it("sends what is actually on air, including the Extra Verse and its measured width", () => {
    showScripture({ bookId: JOHN, chapter: 3, verse: 16 }, onePerPage(16, 16));
    expect(service.getOverlayState().active!.content).toMatchObject({ formattedReference: "John 3:16" });

    stepAndSettle("next", true);
    const active = service.getOverlayState().active!;
    expect(active.content).toMatchObject({ formattedReference: "John 3:17" });
    expect(active.pages!.useWideWidth).toBe(true);
    // The dashboard copy keeps the planned item for the return path.
    expect(service.getFullState().active!.content).toMatchObject({ formattedReference: "John 3:16" });
  });
});

describe("logging (Req 4.26)", () => {
  it("logs each step at INFO with the user and where it went", () => {
    const info = vi.spyOn(logger, "info");
    showScripture({ bookId: JOHN, chapter: 3, verse: 1 }, onePerPage(1, 1));
    service.stepVerse("previous", "user-1");
    expect(info).toHaveBeenCalledWith("Verse step", { userId: "user-1", context: { direction: "previous", kind: "verse", destination: "John 2:25" } });
  });
});
