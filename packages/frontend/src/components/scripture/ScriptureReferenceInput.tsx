import { useMemo, useCallback, useImperativeHandle, useRef } from "react";
import type { ReactNode, Ref } from "react";
import Select from "react-select";
import type { GroupBase, SelectInstance } from "react-select";
import { BIBLE_BOOKS, MAX_CHAPTERS, MAX_VERSES, getChaptersForBook, getVerseRange } from "@invisible-av-booth/shared";
import { darkSelectStyles } from "../../theme/selectStyles";
import { NumericInput, matchesNumberPrefix, sanitizeNumericInput } from "./numericSelect";
import { cascadeBookChange, cascadeChapterChange, cascadeVerseChange, cascadeVerseEndChange, nextFieldToFocus } from "./scriptureCascade";
import type { ScriptureField } from "./scriptureCascade";
import {
  TEST_ID_SCRIPTURE_BOOK_SELECT,
  TEST_ID_SCRIPTURE_CHAPTER_SELECT,
  TEST_ID_SCRIPTURE_VERSE_SELECT,
  TEST_ID_SCRIPTURE_VERSE_END_SELECT,
} from "../../constants/testIds";

interface NumberOption {
  value: number;
  label: string;
}

interface BookOption {
  value: number;
  label: string;
}

interface BookGroup extends GroupBase<BookOption> {
  label: string;
  options: BookOption[];
}

/**
 * How the four fields are arranged:
 * - `default`: Book on its own line, Chapter / Verse / End in a row beneath (the single-reference dialogs).
 * - `inline`: all four on one line (Bulk Scripture, wide layout).
 * - `stacked`: all four on their own lines (Bulk Scripture, narrow layout).
 */
export type ScriptureInputLayout = "default" | "inline" | "stacked";

/** Imperative handle so a parent (the Bulk Scripture dialog) can move focus between rows' inputs. */
export interface ScriptureReferenceInputHandle {
  focusBook: () => void;
  /** Blurs whichever of the four selects has focus, which closes the on-screen keyboard. */
  blur: () => void;
}

interface ScriptureReferenceInputProps {
  bookId: number | null;
  chapter: number | null;
  verse: number | null;
  verseEnd: number | null;
  onBookChange: (bookId: number | null) => void;
  onChapterChange: (chapter: number | null) => void;
  onVerseChange: (verse: number | null) => void;
  onVerseEndChange: (verseEnd: number | null) => void;
  autoFocus?: boolean;
  layout?: ScriptureInputLayout;
  /** Disables all four selects (a bulk save is in progress). */
  disabled?: boolean;
  ref?: Ref<ScriptureReferenceInputHandle>;
  /**
   * Called as the last step of an End Verse selection or clear, in the same event, after any verse swap.
   * Within a row End Verse is the last field, so auto-advance stops there (`nextFieldToFocus`). Moving on to
   * the next row is the parent's decision, and it must happen synchronously in this event because iPadOS
   * only opens or keeps the keyboard for focus changes made inside a user gesture.
   */
  onVerseEndChosen?: () => void;
}

const OLD_TESTAMENT_IDS = Array.from({ length: 39 }, (_, i) => i + 1);
const NEW_TESTAMENT_IDS = Array.from({ length: 27 }, (_, i) => i + 40);

const BOOK_GROUPS: BookGroup[] = [
  { label: "Old Testament", options: OLD_TESTAMENT_IDS.map((id) => ({ value: id, label: BIBLE_BOOKS[id]! })) },
  { label: "New Testament", options: NEW_TESTAMENT_IDS.map((id) => ({ value: id, label: BIBLE_BOOKS[id]! })) },
];

function toNumberOptions(numbers: number[]): NumberOption[] {
  return numbers.map((n) => ({ value: n, label: String(n) }));
}

const DEFAULT_CHAPTER_OPTIONS: NumberOption[] = toNumberOptions(Array.from({ length: MAX_CHAPTERS }, (_, i) => i + 1));
const DEFAULT_VERSE_OPTIONS: NumberOption[] = toNumberOptions(Array.from({ length: MAX_VERSES + 1 }, (_, i) => i));

function buildChapterOptions(bookId: number | null): NumberOption[] {
  if (!bookId) return DEFAULT_CHAPTER_OPTIONS;
  return toNumberOptions(getChaptersForBook(bookId));
}

function buildVerseOptions(bookId: number | null, chapter: number | null): NumberOption[] {
  if (!bookId) return DEFAULT_VERSE_OPTIONS;
  const { min, max } = getVerseRange(bookId, chapter);
  return Array.from({ length: max - min + 1 }, (_, i) => ({ value: min + i, label: String(min + i) }));
}

const bookStyles = darkSelectStyles<BookOption, false, BookGroup>();
const numberStyles = darkSelectStyles<NumberOption>();

/**
 * Shared props for the chapter / verse / end-verse dropdowns: searchable, digits only, prefix match,
 * numeric keypad on tablets (Req 19.10). Module-level so every render passes the same references.
 */
const NUMBER_SELECT_COMPONENTS = { Input: NumericInput<NumberOption, false, GroupBase<NumberOption>> };
const numericSearchProps = {
  isSearchable: true,
  onInputChange: sanitizeNumericInput,
  filterOption: matchesNumberPrefix,
  components: NUMBER_SELECT_COMPONENTS,
} as const;

export function ScriptureReferenceInput({
  bookId,
  chapter,
  verse,
  verseEnd,
  onBookChange,
  onChapterChange,
  onVerseChange,
  onVerseEndChange,
  autoFocus,
  layout = "default",
  disabled = false,
  ref,
  onVerseEndChosen,
}: ScriptureReferenceInputProps): ReactNode {
  // Auto-advance (Req 19.11): refs to the following fields so a selection can move focus to the next
  // empty one. `.focus()` is called synchronously inside onChange (a user gesture) because iPadOS only
  // shows the keyboard for focus made inside a gesture; deferring it would focus without a keyboard.
  const bookRef = useRef<SelectInstance<BookOption, false, BookGroup> | null>(null);
  const chapterRef = useRef<SelectInstance<NumberOption> | null>(null);
  const verseRef = useRef<SelectInstance<NumberOption> | null>(null);
  const verseEndRef = useRef<SelectInstance<NumberOption> | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      focusBook: () => bookRef.current?.focus(),
      blur: () => {
        bookRef.current?.blur();
        chapterRef.current?.blur();
        verseRef.current?.blur();
        verseEndRef.current?.blur();
      },
    }),
    [],
  );
  const advanceFrom = useCallback(
    (changed: ScriptureField, selected: number | null, after: { chapter: number | null; verse: number | null; verseEnd: number | null }) => {
      const next = nextFieldToFocus(changed, selected, after);
      const target = next === "chapter" ? chapterRef : next === "verse" ? verseRef : next === "verseEnd" ? verseEndRef : null;
      target?.current?.focus();
    },
    [],
  );

  const chapterOptions = useMemo(() => buildChapterOptions(bookId), [bookId]);
  const verseOptions = useMemo(() => buildVerseOptions(bookId, chapter), [bookId, chapter]);
  const verseEndOptions = useMemo(() => buildVerseOptions(bookId, chapter), [bookId, chapter]);

  const handleBookChange = useCallback(
    (option: BookOption | null) => {
      const newBookId = option?.value ?? null;
      onBookChange(newBookId);

      const result = cascadeBookChange(newBookId, { chapter, verse, verseEnd });
      if (result.chapter !== undefined) onChapterChange(result.chapter);
      if (result.verse !== undefined) onVerseChange(result.verse);
      if (result.verseEnd !== undefined) onVerseEndChange(result.verseEnd);

      advanceFrom("book", newBookId, {
        chapter: result.chapter !== undefined ? result.chapter : chapter,
        verse: result.verse !== undefined ? result.verse : verse,
        verseEnd: result.verseEnd !== undefined ? result.verseEnd : verseEnd,
      });
    },
    [chapter, verse, verseEnd, onBookChange, onChapterChange, onVerseChange, onVerseEndChange, advanceFrom],
  );

  const handleChapterChange = useCallback(
    (option: NumberOption | null) => {
      const newChapter = option?.value ?? null;
      onChapterChange(newChapter);

      const result = cascadeChapterChange(bookId, newChapter, { verse, verseEnd });
      if (result.verse !== undefined) onVerseChange(result.verse);
      if (result.verseEnd !== undefined) onVerseEndChange(result.verseEnd);

      advanceFrom("chapter", newChapter, {
        chapter: newChapter,
        verse: result.verse !== undefined ? result.verse : verse,
        verseEnd: result.verseEnd !== undefined ? result.verseEnd : verseEnd,
      });
    },
    [bookId, verse, verseEnd, onChapterChange, onVerseChange, onVerseEndChange, advanceFrom],
  );

  const handleVerseChange = useCallback(
    (option: NumberOption | null) => {
      const newVerse = option?.value ?? null;
      const swap = cascadeVerseChange(newVerse, verseEnd);
      if (swap) {
        onVerseChange(swap.verse);
        onVerseEndChange(swap.verseEnd);
      } else {
        onVerseChange(newVerse);
      }

      advanceFrom("verse", newVerse, { chapter, verse: swap ? swap.verse : newVerse, verseEnd: swap ? swap.verseEnd : verseEnd });
    },
    [chapter, verseEnd, onVerseChange, onVerseEndChange, advanceFrom],
  );

  const handleVerseEndChange = useCallback(
    (option: NumberOption | null) => {
      const newVerseEnd = option?.value ?? null;
      const swap = cascadeVerseEndChange(verse, newVerseEnd);
      if (swap) {
        onVerseChange(swap.verse);
        onVerseEndChange(swap.verseEnd);
      } else {
        onVerseEndChange(newVerseEnd);
      }
      onVerseEndChosen?.();
    },
    [verse, onVerseChange, onVerseEndChange, onVerseEndChosen],
  );

  const selectedBook = useMemo(() => {
    if (!bookId) return null;
    return { value: bookId, label: BIBLE_BOOKS[bookId] ?? "" };
  }, [bookId]);

  const selectedChapter = useMemo(() => (chapter !== null && chapter !== undefined ? { value: chapter, label: String(chapter) } : null), [chapter]);
  const selectedVerse = useMemo(() => (verse !== null && verse !== undefined ? { value: verse, label: String(verse) } : null), [verse]);
  const selectedVerseEnd = useMemo(() => (verseEnd !== null && verseEnd !== undefined ? { value: verseEnd, label: String(verseEnd) } : null), [verseEnd]);

  // The four fields are built once and arranged per layout, so the default rendering (single-reference
  // dialogs, session manifest) is unchanged and the Bulk Scripture layouts reuse exactly the same selects.
  const numberFieldClass = layout === "default" ? "fill-remaining" : layout === "inline" ? "scripture-field-number" : undefined;

  const bookField = (
    <div className={layout === "inline" ? "scripture-field-book" : undefined} data-testid={TEST_ID_SCRIPTURE_BOOK_SELECT}>
      <Select<BookOption, false, BookGroup>
        ref={bookRef}
        options={BOOK_GROUPS}
        value={selectedBook}
        onChange={handleBookChange}
        placeholder="Book"
        isClearable
        isSearchable
        isDisabled={disabled}
        autoFocus={autoFocus ?? false}
        styles={bookStyles}
        menuPortalTarget={document.body}
      />
    </div>
  );
  const chapterField = (
    <div className={numberFieldClass} data-testid={TEST_ID_SCRIPTURE_CHAPTER_SELECT}>
      <Select<NumberOption>
        ref={chapterRef}
        options={chapterOptions}
        value={selectedChapter}
        onChange={handleChapterChange}
        placeholder="Ch"
        isClearable
        isDisabled={disabled}
        {...numericSearchProps}
        styles={numberStyles}
        menuPortalTarget={document.body}
      />
    </div>
  );
  const verseField = (
    <div className={numberFieldClass} data-testid={TEST_ID_SCRIPTURE_VERSE_SELECT}>
      <Select<NumberOption>
        ref={verseRef}
        options={verseOptions}
        value={selectedVerse}
        onChange={handleVerseChange}
        placeholder="Verse"
        isClearable
        isDisabled={disabled}
        {...numericSearchProps}
        styles={numberStyles}
        menuPortalTarget={document.body}
      />
    </div>
  );
  const verseEndField = (
    <div className={numberFieldClass} data-testid={TEST_ID_SCRIPTURE_VERSE_END_SELECT}>
      <Select<NumberOption>
        ref={verseEndRef}
        options={verseEndOptions}
        value={selectedVerseEnd}
        onChange={handleVerseEndChange}
        placeholder="End"
        isClearable
        isDisabled={disabled}
        {...numericSearchProps}
        styles={numberStyles}
        menuPortalTarget={document.body}
      />
    </div>
  );

  if (layout === "inline") {
    return (
      <div className="scripture-input-inline">
        {bookField}
        {chapterField}
        {verseField}
        {verseEndField}
      </div>
    );
  }

  if (layout === "stacked") {
    return (
      <div className="scripture-input-stacked layout-column gap-standard">
        {bookField}
        {chapterField}
        {verseField}
        {verseEndField}
      </div>
    );
  }

  return (
    <>
      {bookField}
      <div className="manifest-scripture-row">
        {chapterField}
        {verseField}
        {verseEndField}
      </div>
    </>
  );
}
