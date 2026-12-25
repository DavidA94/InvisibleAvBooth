import { TEST_ID_LOWER_THIRD_PAGINATION, TEST_ID_LOWER_THIRD_PAGE_INFO } from "../../constants/testIds";
import type { ReactNode } from "react";
import type { PageBreakdown, LowerThirdItem } from "@invisible-av-booth/shared";
import { formatPageRange } from "./pageReference";

interface PaginationControlsProps {
  item: LowerThirdItem;
  pages: PageBreakdown;
  transitionLocked: boolean;
  /**
   * True while an Extra Verse is on screen (lower-thirds Req 4.20, 5.33). Paging has no meaning outside
   * the planned pages and the backend rejects it, so the buttons are disabled instead of failing on tap.
   * The planned page range stays visible as context for where the return row leads.
   */
  outsidePlannedRange?: boolean;
  onPageNext: () => void;
  onPagePrevious: () => void;
}

function formatPageReference(item: LowerThirdItem, pages: PageBreakdown): string {
  const currentPageInfo = pages.pages[pages.currentPage - 1];
  return currentPageInfo ? formatPageRange(item, currentPageInfo) : "";
}

export function PaginationControls({
  item,
  pages,
  transitionLocked,
  outsidePlannedRange = false,
  onPageNext,
  onPagePrevious,
}: PaginationControlsProps): ReactNode {
  const locked = transitionLocked || outsidePlannedRange;
  return (
    <div className="lt-pagination" data-testid={TEST_ID_LOWER_THIRD_PAGINATION}>
      <button className="lt-action-btn lt-pagination-btn" onClick={onPagePrevious} disabled={locked || pages.currentPage <= 1} aria-label="Previous page">
        ◀
      </button>
      <span className="lt-page-info" data-testid={TEST_ID_LOWER_THIRD_PAGE_INFO}>
        {formatPageReference(item, pages)}
      </span>
      <button
        className="lt-action-btn lt-pagination-btn"
        onClick={onPageNext}
        disabled={locked || pages.currentPage >= pages.totalPages}
        aria-label="Next page"
      >
        ▶
      </button>
    </div>
  );
}
