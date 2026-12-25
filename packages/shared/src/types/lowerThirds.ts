import type { ScriptureReference } from "../interpolation.js";

// ── Lower-Third Types ─────────────────────────────────────────────────────────

export type LowerThirdType = "Title" | "TitleSubtitle" | "Scripture";
export type AnimationPhase = "hidden" | "showing" | "visible" | "dismissing";
export type LowerThirdStyle = "blue_rhombus";

// ── Content Types ─────────────────────────────────────────────────────────────

export interface TitleContent {
  title: string;
}

export interface TitleSubtitleContent {
  title: string;
  subtitle: string;
}

export interface VerseData {
  verseNumber: number;
  text: string;
}

export interface ScriptureContent {
  reference: ScriptureReference;
  formattedReference: string;
  verses: VerseData[];
}

// ── Pagination ────────────────────────────────────────────────────────────────

export interface PageInfo {
  pageNumber: number;
  startVerse: number;
  endVerse: number;
}

export interface PageBreakdown {
  totalPages: number;
  currentPage: number;
  pages: PageInfo[];
  useWideWidth: boolean;
}

// ── Library Item ──────────────────────────────────────────────────────────────

export interface LowerThirdItem {
  id: string;
  type: LowerThirdType;
  style: LowerThirdStyle;
  content: TitleContent | TitleSubtitleContent | ScriptureContent;
  autoDismissMs: number | null;
  source: "template" | "volunteer";
  templateId: string | null;
  templateName: string | null;
  used: boolean;
  createdAt: string;
  pages: PageBreakdown | null;
}

// ── Verse Stepping (lower-thirds spec Req 4.16-4.27) ──────────────────────────

/** Chronological direction: "previous" is toward earlier verses, "next" toward later ones. */
export type VerseStepDirection = "previous" | "next";

/**
 * What one tap on a Verse Step Row will put on screen. The backend computes these so the frontend never
 * needs Bible data and every tablet gets the same answer from the same state broadcast.
 */
export interface StepTarget {
  /** "verse": a verse outside the planned range. "return": back onto the planned pages. */
  kind: "verse" | "return";
  /** A single verse, or for "return" the planned page's range (verse..verseEnd). Label it with `formatStepReference`. */
  reference: ScriptureReference;
  /** First words of the verse (or of the planned page), capped so the payload stays small. The UI cuts it with CSS. */
  hintText: string;
  /** Different chapter (or book) than what is on screen now: shows a "New chapter" tag. */
  crossesChapter: boolean;
  /** Different book than what is on screen now: shows a "New book" tag. Implies `crossesChapter`. */
  crossesBook: boolean;
}

/** A single verse on screen that is outside the item's planned range. Never saved (Risk 9). */
export interface ExtraVerse {
  side: "before" | "after";
  /** 1 = the verse right next to the planned range. */
  steps: number;
  reference: ScriptureReference;
  formattedReference: string;
  verse: VerseData;
}

export interface VerseStepState {
  /** The Extra Verse on screen, or null while on a planned page. */
  outside: ExtraVerse | null;
  /** Top row: null when no previous step is offered. */
  previous: StepTarget | null;
  /** Bottom row: null when no next step is offered. */
  next: StepTarget | null;
}

// ── State ─────────────────────────────────────────────────────────────────────

export interface LowerThirdState {
  active: LowerThirdItem | null;
  library: LowerThirdItem[];
  phase: AnimationPhase;
  autoDismissAt: string | null;
  overlayConnected: boolean;
  overlayResolutionCorrect: boolean;
  /** Last size the overlay reported (Req 2.8); null when no overlay is connected or it has not reported yet. */
  overlayResolution: { width: number; height: number } | null;
  transitionLocked: boolean;
  overlayStale: boolean;
  /** Verse-step state for the active Scripture item; null when nothing is active or it is not Scripture. */
  verseStep: VerseStepState | null;
}

// ── Commands (dashboard → backend) ────────────────────────────────────────────

export interface AddLowerThirdInput {
  type: LowerThirdType;
  content: TitleContent | TitleSubtitleContent | { reference: ScriptureReference };
  autoDismissMs?: number;
}

export interface EditLowerThirdInput {
  content?: TitleContent | TitleSubtitleContent | { reference: ScriptureReference };
  autoDismissMs?: number;
}

export type LowerThirdCommand =
  | { type: "activate"; itemId: string; skipAnimation?: boolean; startPage?: number }
  | { type: "dismiss-active" }
  | { type: "force-clear" }
  | { type: "add-to-library"; input: AddLowerThirdInput }
  | { type: "remove-from-library"; itemId: string }
  | { type: "edit-library-item"; itemId: string; patch: EditLowerThirdInput }
  | { type: "page-next" }
  | { type: "page-previous" }
  | { type: "step-verse"; direction: VerseStepDirection };
