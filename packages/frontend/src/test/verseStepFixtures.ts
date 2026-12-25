import type { ExtraVerse, StepTarget, VerseStepState } from "@invisible-av-booth/shared";

/** A "John 3:15" style step target by default: a plain verse in the same chapter, no jump tag. */
export function stepTarget(overrides: Partial<StepTarget> = {}): StepTarget {
  return {
    kind: "verse",
    reference: { bookId: 43, chapter: 3, verse: 15 },
    hintText: "That whosoever believeth in him should not perish",
    crossesChapter: false,
    crossesBook: false,
    ...overrides,
  };
}

export function extraVerse(overrides: Partial<ExtraVerse> = {}): ExtraVerse {
  return {
    side: "before",
    steps: 1,
    reference: { bookId: 43, chapter: 3, verse: 15 },
    formattedReference: "John 3:15",
    verse: { verseNumber: 15, text: "That whosoever believeth in him should not perish." },
    ...overrides,
  };
}

/** Neutral by default: on a planned page with nothing offered. Override `previous` / `next` / `outside` per test. */
export function verseStepState(overrides: Partial<VerseStepState> = {}): VerseStepState {
  return { outside: null, previous: null, next: null, ...overrides };
}
