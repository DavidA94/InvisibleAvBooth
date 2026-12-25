import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { LowerThirdItem, PageBreakdown } from "@invisible-av-booth/shared";
import { NextPagePreview } from "./NextPagePreview";
import { TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW } from "../../constants/testIds";

const item = {
  type: "Scripture",
  content: {
    reference: { bookId: 43, chapter: 3, verse: 14, verseEnd: 16 },
    formattedReference: "John 3:14-16",
    verses: [
      { verseNumber: 14, text: "And as Moses lifted up the serpent" },
      { verseNumber: 15, text: "That whosoever believeth in him" },
      { verseNumber: 16, text: "For God so loved the world" },
    ],
  },
} as unknown as LowerThirdItem;

function pagesAt(currentPage: number): PageBreakdown {
  return {
    totalPages: 2,
    currentPage,
    pages: [
      { pageNumber: 1, startVerse: 14, endVerse: 15 },
      { pageNumber: 2, startVerse: 16, endVerse: 16 },
    ],
    useWideWidth: false,
  };
}

describe("NextPagePreview", () => {
  it("shows the next page's reference and its first words", () => {
    render(<NextPagePreview item={item} pages={pagesAt(1)} />);
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).toHaveTextContent("John 3:16: For God so loved the world");
  });

  it("shows only the first verse of a multi-verse next page", () => {
    const pages: PageBreakdown = {
      totalPages: 2,
      currentPage: 1,
      pages: [
        { pageNumber: 1, startVerse: 14, endVerse: 14 },
        { pageNumber: 2, startVerse: 15, endVerse: 16 },
      ],
      useWideWidth: false,
    };
    render(<NextPagePreview item={item} pages={pages} />);
    const text = screen.getByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW).textContent;
    expect(text).toContain("John 3:15-16: That whosoever believeth in him");
    expect(text).not.toContain("For God so loved");
  });

  it("renders nothing on the last page", () => {
    render(<NextPagePreview item={item} pages={pagesAt(2)} />);
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).not.toBeInTheDocument();
  });

  it("renders nothing for a single-page item", () => {
    const single: PageBreakdown = { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 14, endVerse: 16 }], useWideWidth: false };
    render(<NextPagePreview item={item} pages={single} />);
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).not.toBeInTheDocument();
  });

  it("renders nothing when the next page's verses are missing, instead of a blank line", () => {
    const withoutVerses = { ...item, content: { ...(item.content as object), verses: [] } } as unknown as LowerThirdItem;
    render(<NextPagePreview item={withoutVerses} pages={pagesAt(1)} />);
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).not.toBeInTheDocument();
  });
});
