import type { Database } from "better-sqlite3";

/**
 * One verse's address in the KJV table. `verseNumber` 0 is a Psalm superscription (title), which the
 * data stores as a real row and the rest of the lower-third system already treats as a verse.
 */
export interface VerseLocation {
  bookId: number;
  chapter: number;
  verseNumber: number;
}

export interface LocatedVerse extends VerseLocation {
  text: string;
}

interface KjvRow {
  BOOKID: number;
  CHAPTERNO: number;
  VERSENO: number;
  VERSETEXT: string;
}

/**
 * The single place that knows Bible reading order (lower-thirds spec Req 4.18, design "Verse Stepping").
 *
 * Why a separate class: `LowerThirdService` should decide WHEN to step, not HOW verses are ordered.
 * Keeping order behind this small boundary means a second translation (or a differently keyed table)
 * replaces this class and nothing else.
 *
 * Ordering assumption (Risk 10): `BOOKID` is canonical Bible order (1 = Genesis ... 66 = Revelation).
 * Verified against the shipped data. If that ever stops being true, stepping across a book boundary
 * would land in the wrong book, so recheck it whenever the kjv data changes.
 *
 * Uses SQLite row-value comparison so one query handles "next verse in this chapter", "first verse of
 * the next chapter" and "first verse of the next book" alike, with no chapter/book length tables.
 * The table has no index, so each lookup is a full scan (~5 ms for 31k rows). That is fine for the
 * two lookups per activation or step; add an index on (BOOKID, CHAPTERNO, VERSENO) if that changes.
 */
export class ScriptureNavigator {
  constructor(private readonly database: Database) {}

  /** The verse immediately before `location`, or null at Genesis 1:1 (or the first verse stored). */
  getVerseBefore(location: VerseLocation): LocatedVerse | null {
    const row = this.database
      .prepare(
        `SELECT BOOKID, CHAPTERNO, VERSENO, VERSETEXT FROM kjv
         WHERE (BOOKID, CHAPTERNO, VERSENO) < (?, ?, ?)
         ORDER BY BOOKID DESC, CHAPTERNO DESC, VERSENO DESC LIMIT 1`,
      )
      .get(location.bookId, location.chapter, location.verseNumber) as KjvRow | undefined;
    return row ? this._toLocated(row) : null;
  }

  /** The verse immediately after `location`, or null at Revelation 22:21 (or the last verse stored). */
  getVerseAfter(location: VerseLocation): LocatedVerse | null {
    const row = this.database
      .prepare(
        `SELECT BOOKID, CHAPTERNO, VERSENO, VERSETEXT FROM kjv
         WHERE (BOOKID, CHAPTERNO, VERSENO) > (?, ?, ?)
         ORDER BY BOOKID ASC, CHAPTERNO ASC, VERSENO ASC LIMIT 1`,
      )
      .get(location.bookId, location.chapter, location.verseNumber) as KjvRow | undefined;
    return row ? this._toLocated(row) : null;
  }

  private _toLocated(row: KjvRow): LocatedVerse {
    return { bookId: row.BOOKID, chapter: row.CHAPTERNO, verseNumber: row.VERSENO, text: row.VERSETEXT };
  }
}
