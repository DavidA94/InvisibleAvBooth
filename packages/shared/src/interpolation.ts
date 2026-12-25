import { BIBLE_BOOKS } from "./bibleBooks.js";

export interface ScriptureReference {
  bookId: number;
  chapter: number;
  verse: number;
  verseEnd?: number;
}

export interface SessionManifestFields {
  speaker?: string;
  title?: string;
  scripture?: ScriptureReference;
}

const DEFAULT_TEMPLATE = "{Date} – {Speaker} – {Title}";

export function formatScripture(ref: ScriptureReference): string {
  const bookName = BIBLE_BOOKS[ref.bookId] ?? `Book ${ref.bookId}`;
  // verse 0 with no verseEnd → chapter only (e.g., "Psalm 23")
  if (ref.verse === 0 && !ref.verseEnd) return `${bookName} ${ref.chapter}`;
  // verse 0 with verseEnd → range starting at 1 (e.g., "Psalm 23:1-2")
  const displayVerse = ref.verse === 0 ? 1 : ref.verse;
  const base = `${bookName} ${ref.chapter}:${displayVerse}`;
  // Don't show range if start and end are the same (e.g., verse 0 with verseEnd 1 → "Psalm 3:1" not "Psalm 3:1-1")
  if (ref.verseEnd && ref.verseEnd !== displayVerse) return `${base}-${ref.verseEnd}`;
  return base;
}

/**
 * Label for a Verse Step target (lower-thirds spec Req 5.30-5.32): a single verse, a page range
 * (the "return" row), or a Psalm title.
 *
 * Why not `formatScripture`: that formatter treats verse 0 as "the whole chapter" and shifts a verse-0
 * range to start at 1, which is right for a library reference but wrong here. A step target is always
 * an exact verse or an exact page, and the numbers must match what the volunteer sees on the page
 * controls (`formatPageRange` prints the literal start-end). A lone verse 0 is the Psalm title, so it
 * is labelled as such instead of printing "Psalm 3:0".
 */
export function formatStepReference(ref: ScriptureReference): string {
  const bookName = BIBLE_BOOKS[ref.bookId] ?? `Book ${ref.bookId}`;
  const isRange = ref.verseEnd !== undefined && ref.verseEnd !== ref.verse;
  if (ref.verse === 0 && !isRange) return `${bookName} ${ref.chapter} (title)`;
  return isRange ? `${bookName} ${ref.chapter}:${ref.verse}-${ref.verseEnd}` : `${bookName} ${ref.chapter}:${ref.verse}`;
}

/**
 * Today's date as YYYY-MM-DD in the local time zone of the machine running the code.
 *
 * Why not `toISOString().slice(0, 10)`: that is the UTC date, so an evening service in a US
 * time zone would show tomorrow's date in titles and lower thirds. Both the backend and the
 * frontend must use this helper so {Date} never differs between them.
 */
export function formatLocalDate(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Interpolates a template string with manifest fields.
 * Both frontend and backend call this — single source of truth.
 */
export function interpolateTemplate(manifest: SessionManifestFields, template?: string, verseTextResolver?: (ref: ScriptureReference) => string): string {
  const t = template?.trim() || DEFAULT_TEMPLATE;
  const today = formatLocalDate();
  const speaker = manifest.speaker?.trim() || "[No Speaker]";
  const title = manifest.title?.trim() || "[No Title]";
  const scripture = manifest.scripture ? formatScripture(manifest.scripture) : "[No Scripture]";

  let result = t
    .replace(/\{Date\}/g, today)
    .replace(/\{Speaker\}/g, speaker)
    .replace(/\{Title\}/g, title)
    .replace(/\{Scripture\}/g, scripture);

  result = result.replace(/\{verseText\}/g, () => {
    if (!manifest.scripture) return "[No Verse Text]";
    if (!verseTextResolver) {
      return `${formatScripture(manifest.scripture)} (full text included on stream; visible here after saving)`;
    }
    return verseTextResolver(manifest.scripture);
  });

  return result;
}

/** @deprecated Use interpolateTemplate instead */
export const interpolateStreamTitle = interpolateTemplate;
