import type { CommandResult, ExtraVerse, StepTarget, VerseStepState } from "@invisible-av-booth/shared";

/** Lower-thirds state as pushed over `stc:lower-third:state`. Happy path by default: overlay connected, nothing active. */
export interface LowerThirdStatePayload {
  active: Record<string, unknown> | null;
  library: unknown[];
  phase: "hidden" | "showing" | "visible" | "dismissing";
  autoDismissAt: null;
  overlayConnected: boolean;
  overlayResolutionCorrect: boolean;
  transitionLocked: boolean;
  overlayStale: boolean;
  /** Verse-step state for the active scripture (lower-thirds spec Req 4.23); null when nothing is active. */
  verseStep: VerseStepState | null;
}

const LOWER_THIRD_STATE_DEFAULTS: LowerThirdStatePayload = {
  active: null,
  library: [],
  phase: "hidden",
  autoDismissAt: null,
  overlayConnected: true,
  overlayResolutionCorrect: true,
  transitionLocked: false,
  overlayStale: false,
  verseStep: null,
};

export function lowerThirdStatePayload(overrides: Partial<LowerThirdStatePayload> = {}): LowerThirdStatePayload {
  return { ...LOWER_THIRD_STATE_DEFAULTS, ...overrides };
}

/** Acknowledgement for `cts:lower-third:command`. Success by default; pass an error message to simulate a rejected command. */
export function lowerThirdCommandResultPayload(error?: string): CommandResult {
  return error === undefined ? { success: true } : { success: false, error };
}

const SCRIPTURE_VERSES = [
  { verseNumber: 14, text: "And as Moses lifted up the serpent in the wilderness, even so must the Son of man be lifted up:" },
  { verseNumber: 15, text: "That whosoever believeth in him should not perish, but have eternal life." },
  { verseNumber: 16, text: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish." },
];

/**
 * An active scripture item, John 3:14-16 split into two pages (14-15, then 16), on the given page.
 * Defaults to the first page. Same factory for the mock and the assertions (steering: payload factories).
 */
export function scriptureItemPayload(currentPage = 1, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "item-scripture",
    type: "Scripture",
    style: "blue_rhombus",
    content: { reference: { bookId: 43, chapter: 3, verse: 14, verseEnd: 16 }, formattedReference: "John 3:14-16", verses: SCRIPTURE_VERSES },
    autoDismissMs: null,
    source: "volunteer",
    templateId: null,
    templateName: null,
    used: true,
    createdAt: "2026-01-01T00:00:00Z",
    pages: {
      totalPages: 2,
      currentPage,
      pages: [
        { pageNumber: 1, startVerse: 14, endVerse: 15 },
        { pageNumber: 2, startVerse: 16, endVerse: 16 },
      ],
      useWideWidth: false,
    },
    ...overrides,
  };
}

/** A step target that goes to John 2:25 (one chapter back) by default. */
export function stepTargetPayload(overrides: Partial<StepTarget> = {}): StepTarget {
  return {
    kind: "verse",
    reference: { bookId: 43, chapter: 2, verse: 25 },
    hintText: "And needed not that any should testify of man: for he knew what was in man.",
    crossesChapter: true,
    crossesBook: false,
    ...overrides,
  };
}

export function extraVersePayload(overrides: Partial<ExtraVerse> = {}): ExtraVerse {
  return {
    side: "before",
    steps: 1,
    reference: { bookId: 43, chapter: 2, verse: 25 },
    formattedReference: "John 2:25",
    verse: { verseNumber: 25, text: "And needed not that any should testify of man: for he knew what was in man." },
    ...overrides,
  };
}

export function verseStepPayload(overrides: Partial<VerseStepState> = {}): VerseStepState {
  return { outside: null, previous: null, next: null, ...overrides };
}
