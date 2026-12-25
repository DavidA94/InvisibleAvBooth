import { useRef } from "react";
import type { ReactNode } from "react";
import type { LowerThirdItem, PageBreakdown, VerseStepDirection, VerseStepState } from "@invisible-av-booth/shared";
import { TEST_ID_LOWER_THIRD_EXPANDED_STRIP, TEST_ID_LOWER_THIRD_STEP_NEXT_SLOT, TEST_ID_LOWER_THIRD_STEP_PREVIOUS_SLOT } from "../../constants/testIds";
import { useResizeObserver } from "../../hooks/useResizeObserver";
import { remToPx } from "../../utils/rem";
import { PaginationControls } from "./PaginationControls";
import { NextPagePreview } from "./NextPagePreview";
import { VerseStepRow } from "./VerseStepRow";

/**
 * Below this strip width the two columns stack (Req 5.35). Measured against the strip itself, in rem,
 * converted at comparison time (steering §10): the dashboard scales the root font size, so a fixed px
 * number would stack at different sizes on different tablets. A portrait tablet's strip is roughly
 * 43rem, a phone's well under 36rem. Tune on a real tablet (tasks 79).
 */
export const EXPANDED_STRIP_STACK_BELOW_REM = 36;

interface ExpandedControlStripProps {
  item: LowerThirdItem;
  pages: PageBreakdown | null;
  verseStep: VerseStepState | null;
  transitionLocked: boolean;
  onPageNext: () => void;
  onPagePrevious: () => void;
  onStepVerse: (direction: VerseStepDirection) => void;
}

/**
 * The Expanded View's controls under the verse text (lower-thirds spec Req 5.28-5.40).
 *
 * LEFT column: the page controls, and under them a muted preview of the next planned page.
 * RIGHT column: two fixed rows, previous on top and next below, for stepping outside the planned verses.
 * Both columns are two rows tall so row 1 sits beside row 1 and row 2 beside row 2.
 *
 * The right column ALWAYS reserves both rows. A step that is not offered leaves an empty slot rather
 * than collapsing, so "next verse" never slides into "previous verse"'s place under a volunteer's
 * thumb (Req 5.30). Collapsing would be tidier and would put the wrong verse on air.
 *
 * This component only lays things out and passes callbacks. What each row does, and whether it exists,
 * is decided by the backend (`verseStep`), so every tablet shows the same thing.
 */
export function ExpandedControlStrip({
  item,
  pages,
  verseStep,
  transitionLocked,
  onPageNext,
  onPagePrevious,
  onStepVerse,
}: ExpandedControlStripProps): ReactNode {
  const stripRef = useRef<HTMLDivElement>(null);
  const width = useResizeObserver(stripRef);
  // width 0 means "not measured yet" (first render, or no layout engine): side by side is the safer first guess on a tablet.
  const stacked = width > 0 && width < remToPx(EXPANDED_STRIP_STACK_BELOW_REM);

  const outside = (verseStep?.outside ?? null) !== null;
  const showPaging = pages !== null && pages.totalPages > 1;
  const previous = verseStep?.previous ?? null;
  const next = verseStep?.next ?? null;
  const hasRightColumn = previous !== null || next !== null;

  if (!showPaging && !hasRightColumn) return null;

  return (
    <div ref={stripRef} className="lt-strip" data-testid={TEST_ID_LOWER_THIRD_EXPANDED_STRIP} data-state={stacked ? "stacked" : "side-by-side"}>
      <div className="lt-strip-left">
        {showPaging && pages && (
          <>
            <PaginationControls
              item={item}
              pages={pages}
              transitionLocked={transitionLocked}
              outsidePlannedRange={outside}
              onPageNext={onPageNext}
              onPagePrevious={onPagePrevious}
            />
            {!outside && <NextPagePreview item={item} pages={pages} />}
          </>
        )}
      </div>
      <div className="lt-strip-divider" aria-hidden="true" />
      <div className="lt-strip-right">
        {previous ? (
          <VerseStepRow direction="previous" target={previous} disabled={transitionLocked} onStep={onStepVerse} />
        ) : (
          <div className="lt-step-slot" data-testid={TEST_ID_LOWER_THIRD_STEP_PREVIOUS_SLOT} />
        )}
        {next ? (
          <VerseStepRow direction="next" target={next} disabled={transitionLocked} onStep={onStepVerse} />
        ) : (
          <div className="lt-step-slot" data-testid={TEST_ID_LOWER_THIRD_STEP_NEXT_SLOT} />
        )}
      </div>
    </div>
  );
}
