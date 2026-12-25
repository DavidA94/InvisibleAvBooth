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

/**
 * Real KJV verses used to exercise the overlay's push-up animation in a real browser, where line wrapping
 * decides the heights. Esther 8:9 is the longest verse in the KJV, "Jesus wept" the shortest.
 */
export const OVERLAY_TEST_VERSES = {
  esther89: [
    {
      verseNumber: 9,
      text: "Then were the king's scribes called at that time in the third month, that is, the month Sivan, on the three and twentieth day thereof; and it was written according to all that Mordecai commanded unto the Jews, and to the lieutenants, and the deputies and rulers of the provinces which are from India unto Ethiopia, an hundred twenty and seven provinces, unto every province according to the writing thereof, and unto every people after their language, and to the Jews according to their writing, and according to their language.",
    },
  ],
  john314to15: [
    {
      verseNumber: 14,
      text: "And as Moses lifted up the serpent in the wilderness, even so must the Son of man be lifted up:",
    },
    {
      verseNumber: 15,
      text: "That whosoever believeth in him should not perish, but have eternal life.",
    },
  ],
  john316: [
    {
      verseNumber: 16,
      text: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.",
    },
  ],
} as const;

/** A one-page scripture item for the overlay page, with the plate width the measurement would have chosen. */
export function overlayScriptureItemPayload(
  id: string,
  verses: ReadonlyArray<{ verseNumber: number; text: string }>,
  useWideWidth: boolean,
): Record<string, unknown> {
  return {
    id,
    type: "Scripture",
    style: "blue_rhombus",
    content: { reference: { bookId: 1, chapter: 1, verse: verses[0]!.verseNumber }, formattedReference: `Test ${id}`, verses },
    autoDismissMs: null,
    source: "volunteer",
    templateId: null,
    templateName: null,
    used: true,
    createdAt: "2026-01-01T00:00:00Z",
    pages: {
      totalPages: 1,
      currentPage: 1,
      pages: [{ pageNumber: 1, startVerse: verses[0]!.verseNumber, endVerse: verses[verses.length - 1]!.verseNumber }],
      useWideWidth,
    },
  };
}
