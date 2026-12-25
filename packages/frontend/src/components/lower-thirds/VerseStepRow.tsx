import type { ReactNode } from "react";
import { formatStepReference } from "@invisible-av-booth/shared";
import type { StepTarget, VerseStepDirection } from "@invisible-av-booth/shared";
import { TEST_ID_LOWER_THIRD_STEP_NEXT_ROW, TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW } from "../../constants/testIds";

interface VerseStepRowProps {
  direction: VerseStepDirection;
  target: StepTarget;
  /** Transition lock (including a step waiting on a measurement). Force Clear is elsewhere and is never disabled. */
  disabled: boolean;
  onStep: (direction: VerseStepDirection) => void;
}

function describeTag(target: StepTarget): string | null {
  if (target.crossesBook) return "New book";
  if (target.crossesChapter) return "New chapter";
  return null;
}

/**
 * One tappable row in the Expanded View's right-hand column: an arrow, the verse (or planned page) it
 * leads to, a "New chapter" / "New book" tag when it jumps, and the first words of what will appear
 * (lower-thirds spec Req 5.30-5.32, 5.40).
 *
 * Design constraints worth preserving:
 * - The reference is never truncated and the hint is: the reference is what tells the volunteer where
 *   they are about to go; the hint is a courtesy. CSS gives the hint whatever width is left.
 * - It is a single button with the whole row as the target (min 2.75rem tall), because it puts words
 *   on the stream with no confirmation. The row says exactly what it will show instead.
 * - The arrow glyphs match the page controls (Req 5.30) so "previous" and "next" read the same
 *   everywhere; position (a separate column) and the reference on the row keep them from being confused.
 */
export function VerseStepRow({ direction, target, disabled, onStep }: VerseStepRowProps): ReactNode {
  const label = formatStepReference(target.reference);
  const tag = describeTag(target);
  const isReturn = target.kind === "return";
  const arrow = direction === "previous" ? "◀" : "▶";

  const accessibleName = isReturn
    ? `Return to planned verses: ${label}${tag ? `, ${tag.toLowerCase()}` : ""}`
    : `${direction === "previous" ? "Previous" : "Next"} verse: ${label}${tag ? `, ${tag.toLowerCase()}` : ""}`;

  return (
    <button
      type="button"
      className="lt-step-row"
      onClick={() => onStep(direction)}
      disabled={disabled}
      aria-label={accessibleName}
      data-testid={direction === "previous" ? TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW : TEST_ID_LOWER_THIRD_STEP_NEXT_ROW}
      data-state={disabled ? "disabled" : "available"}
    >
      <span className="lt-step-arrow" aria-hidden="true">
        {arrow}
      </span>
      <span className="lt-step-reference" aria-hidden="true">
        {isReturn ? `Back to ${label}` : label}
        {tag && <span className="lt-step-tag">{tag}</span>}
        <span className="lt-step-colon">:</span>
      </span>
      <span className="lt-step-hint" aria-hidden="true">
        {target.hintText}
      </span>
    </button>
  );
}
