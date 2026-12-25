import BetterSqlite3 from "better-sqlite3";
import { describe, it, expect, beforeEach } from "vitest";
import type { Database } from "better-sqlite3";
import { ScriptureNavigator } from "./scriptureNavigator.js";
import { applySchema } from "../database/schema.js";

// Tiny fixture with every boundary the navigator must cross: a Psalm title (verse 0), a chapter end,
// a book end (Malachi -> Matthew crosses the testament line), and the first and last verses of the Bible.
const ROWS: Array<[number, number, number, string]> = [
  [1, 1, 1, "Gen 1:1"],
  [1, 1, 2, "Gen 1:2"],
  [1, 2, 1, "Gen 2:1"],
  [19, 3, 0, "Psalm 3 title"],
  [19, 3, 1, "Psalm 3:1"],
  [19, 2, 12, "Psalm 2:12"],
  [39, 4, 6, "Mal 4:6"],
  [40, 1, 1, "Matt 1:1"],
  [66, 22, 21, "Rev 22:21"],
];

let navigator: ScriptureNavigator;

beforeEach(() => {
  const database: Database = new BetterSqlite3(":memory:");
  applySchema(database);
  const insert = database.prepare("INSERT INTO kjv (BOOKID, CHAPTERNO, VERSENO, VERSETEXT) VALUES (?, ?, ?, ?)");
  for (const row of ROWS) insert.run(...row);
  navigator = new ScriptureNavigator(database);
});

describe("ScriptureNavigator", () => {
  it.each`
    from                                          | expected
    ${{ bookId: 1, chapter: 1, verseNumber: 2 }}  | ${"Gen 1:1"}
    ${{ bookId: 1, chapter: 2, verseNumber: 1 }}  | ${"Gen 1:2"}
    ${{ bookId: 19, chapter: 3, verseNumber: 1 }} | ${"Psalm 3 title"}
    ${{ bookId: 19, chapter: 3, verseNumber: 0 }} | ${"Psalm 2:12"}
    ${{ bookId: 40, chapter: 1, verseNumber: 1 }} | ${"Mal 4:6"}
    ${{ bookId: 1, chapter: 1, verseNumber: 1 }}  | ${null}
  `("getVerseBefore $from -> $expected", ({ from, expected }) => {
    expect(navigator.getVerseBefore(from)?.text ?? null).toBe(expected);
  });

  it.each`
    from                                            | expected
    ${{ bookId: 1, chapter: 1, verseNumber: 1 }}    | ${"Gen 1:2"}
    ${{ bookId: 1, chapter: 1, verseNumber: 2 }}    | ${"Gen 2:1"}
    ${{ bookId: 19, chapter: 3, verseNumber: 0 }}   | ${"Psalm 3:1"}
    ${{ bookId: 39, chapter: 4, verseNumber: 6 }}   | ${"Matt 1:1"}
    ${{ bookId: 66, chapter: 22, verseNumber: 21 }} | ${null}
  `("getVerseAfter $from -> $expected", ({ from, expected }) => {
    expect(navigator.getVerseAfter(from)?.text ?? null).toBe(expected);
  });

  it("returns the full address of the neighbor, not just its text", () => {
    expect(navigator.getVerseAfter({ bookId: 39, chapter: 4, verseNumber: 6 })).toEqual({ bookId: 40, chapter: 1, verseNumber: 1, text: "Matt 1:1" });
  });
});
