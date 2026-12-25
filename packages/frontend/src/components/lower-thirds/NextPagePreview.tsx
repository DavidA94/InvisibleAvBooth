import type { ReactNode } from "react";
import type { LowerThirdItem, PageBreakdown } from "@invisible-av-booth/shared";
import { TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW } from "../../constants/testIds";
import { formatPageRange, versesInPage } from "./pageReference";

interface NextPagePreviewProps {
  item: LowerThirdItem;
  pages: PageBreakdown;
}

/**
 * One small grey line under the page controls: where the next planned page starts, so the volunteer
 * can tell, before tapping Next, which words are coming (lower-thirds spec Req 5.29).
 *
 * Display-only on purpose. It is muted and not tappable so it cannot be mistaken for a control; the
 * page controls above it do the paging. Renders nothing when there is no next planned page, which is
 * also what keeps it out of the way of the next-verse row (they share the right-hand idea of "what
 * comes next" but never appear together).
 *
 * The line is cut by CSS (one line, ellipsis), not by counting characters, so it fits whatever width
 * the strip has on the volunteer's device.
 */
export function NextPagePreview({ item, pages }: NextPagePreviewProps): ReactNode {
  if (pages.currentPage >= pages.totalPages) return null;
  const nextPage = pages.currentPage + 1;
  const pageInfo = pages.pages[nextPage - 1];
  const firstVerse = pageInfo ? versesInPage(item, pageInfo)[0] : undefined;
  if (!pageInfo || !firstVerse) return null;

  return (
    <p className="lt-next-page-preview" data-testid={TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW}>
      <span className="lt-next-page-preview-ref">{formatPageRange(item, pageInfo)}: </span>
      {firstVerse.text}
    </p>
  );
}
