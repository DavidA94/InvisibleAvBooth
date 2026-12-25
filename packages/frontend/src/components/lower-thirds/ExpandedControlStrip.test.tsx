import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import type { LowerThirdItem, PageBreakdown } from "@invisible-av-booth/shared";
import { ExpandedControlStrip, EXPANDED_STRIP_STACK_BELOW_REM } from "./ExpandedControlStrip";
import { stepTarget, verseStepState, extraVerse } from "../../test/verseStepFixtures";
import {
  TEST_ID_LOWER_THIRD_EXPANDED_STRIP,
  TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW,
  TEST_ID_LOWER_THIRD_PAGINATION,
  TEST_ID_LOWER_THIRD_STEP_NEXT_ROW,
  TEST_ID_LOWER_THIRD_STEP_NEXT_SLOT,
  TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW,
  TEST_ID_LOWER_THIRD_STEP_PREVIOUS_SLOT,
} from "../../constants/testIds";

let mockWidth = 0;
vi.mock("../../hooks/useResizeObserver", () => ({ useResizeObserver: () => mockWidth }));

const item = {
  type: "Scripture",
  content: {
    reference: { bookId: 43, chapter: 3, verse: 1, verseEnd: 5 },
    formattedReference: "John 3:1-5",
    verses: [1, 2, 3, 4, 5].map((verseNumber) => ({ verseNumber, text: `verse ${verseNumber} text` })),
  },
} as unknown as LowerThirdItem;

function pages(currentPage: number): PageBreakdown {
  return {
    totalPages: 3,
    currentPage,
    pages: [
      { pageNumber: 1, startVerse: 1, endVerse: 2 },
      { pageNumber: 2, startVerse: 3, endVerse: 4 },
      { pageNumber: 3, startVerse: 5, endVerse: 5 },
    ],
    useWideWidth: false,
  };
}

function renderStrip(props: Partial<Parameters<typeof ExpandedControlStrip>[0]> = {}) {
  const handlers = { onPageNext: vi.fn(), onPagePrevious: vi.fn(), onStepVerse: vi.fn() };
  render(<ExpandedControlStrip item={item} pages={pages(1)} verseStep={verseStepState()} transitionLocked={false} {...handlers} {...props} />);
  return handlers;
}

beforeEach(() => {
  mockWidth = 0;
});

describe("which rows appear (Req 5.31)", () => {
  it.each`
    scenario                      | page | previous        | next            | expectPrevious | expectNext
    ${"first page of several"}    | ${1} | ${stepTarget()} | ${null}         | ${true}        | ${false}
    ${"a middle page"}            | ${2} | ${null}         | ${null}         | ${false}       | ${false}
    ${"the last page of several"} | ${3} | ${null}         | ${stepTarget()} | ${false}       | ${true}
  `("$scenario", ({ page, previous, next, expectPrevious, expectNext }) => {
    renderStrip({ pages: pages(page), verseStep: verseStepState({ previous, next }) });
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW) !== null).toBe(expectPrevious);
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW) !== null).toBe(expectNext);
  });

  it("a single-page item has no page controls but shows both rows", () => {
    renderStrip({
      pages: { totalPages: 1, currentPage: 1, pages: [{ pageNumber: 1, startVerse: 1, endVerse: 5 }], useWideWidth: false },
      verseStep: verseStepState({ previous: stepTarget(), next: stepTarget() }),
    });
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_PAGINATION)).not.toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toBeInTheDocument();
  });

  it("renders nothing when there are no page controls and no rows to offer", () => {
    renderStrip({ pages: { totalPages: 1, currentPage: 1, pages: [], useWideWidth: false }, verseStep: verseStepState() });
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP)).not.toBeInTheDocument();
  });
});

describe("fixed row positions (Req 5.30)", () => {
  it("keeps an empty slot where an unavailable row would be, so the other row never moves", () => {
    renderStrip({ pages: pages(3), verseStep: verseStepState({ previous: null, next: stepTarget() }) });
    const right = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW).parentElement!;
    // Previous slot first (empty), next row second: next is always the bottom row.
    expect(Array.from(right.children).map((child) => child.getAttribute("data-testid"))).toEqual([
      TEST_ID_LOWER_THIRD_STEP_PREVIOUS_SLOT,
      TEST_ID_LOWER_THIRD_STEP_NEXT_ROW,
    ]);
  });

  it("keeps an empty slot below the previous row when only previous is offered", () => {
    renderStrip({ pages: pages(1), verseStep: verseStepState({ previous: stepTarget(), next: null }) });
    const right = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW).parentElement!;
    expect(Array.from(right.children).map((child) => child.getAttribute("data-testid"))).toEqual([
      TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW,
      TEST_ID_LOWER_THIRD_STEP_NEXT_SLOT,
    ]);
  });
});

describe("left column", () => {
  it("shows the page controls with the Next-page Preview under them on a non-final page", () => {
    renderStrip({ pages: pages(1), verseStep: verseStepState({ previous: stepTarget() }) });
    const left = screen.getByTestId(TEST_ID_LOWER_THIRD_PAGINATION).parentElement!;
    expect(within(left).getByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).toHaveTextContent("John 3:3-4: verse 3 text");
  });

  it("has no preview on the last page (nothing to preview)", () => {
    renderStrip({ pages: pages(3), verseStep: verseStepState({ next: stepTarget() }) });
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).not.toBeInTheDocument();
  });

  it("wires Previous/Next page", () => {
    const handlers = renderStrip({ pages: pages(2), verseStep: verseStepState() });
    fireEvent.click(screen.getByLabelText("Next page"));
    fireEvent.click(screen.getByLabelText("Previous page"));
    expect(handlers.onPageNext).toHaveBeenCalledTimes(1);
    expect(handlers.onPagePrevious).toHaveBeenCalledTimes(1);
  });
});

describe("while outside the planned verses (Req 5.33)", () => {
  const outside = verseStepState({ outside: extraVerse({ side: "after" }), previous: stepTarget({ kind: "return" }), next: stepTarget() });

  it("disables the page controls, hides the preview, and offers both rows", () => {
    renderStrip({ pages: pages(3), verseStep: outside });
    expect(screen.getByLabelText("Next page")).toBeDisabled();
    expect(screen.getByLabelText("Previous page")).toBeDisabled();
    expect(screen.queryByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW)).not.toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toBeEnabled();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toBeEnabled();
  });

  it("sends the direction of the row that was tapped", () => {
    const handlers = renderStrip({ pages: pages(3), verseStep: outside });
    fireEvent.click(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW));
    fireEvent.click(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW));
    expect(handlers.onStepVerse.mock.calls).toEqual([["previous"], ["next"]]);
  });
});

describe("transition lock (Req 5.34)", () => {
  it("disables page controls and both rows", () => {
    renderStrip({ pages: pages(1), transitionLocked: true, verseStep: verseStepState({ previous: stepTarget(), next: stepTarget() }) });
    expect(screen.getByLabelText("Next page")).toBeDisabled();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toBeDisabled();
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toBeDisabled();
  });
});

describe("narrow layout (Req 5.35)", () => {
  // Root font size is 16px in jsdom, so the threshold is rem * 16.
  it.each`
    width                                        | expected
    ${0}                                         | ${"side-by-side"}
    ${EXPANDED_STRIP_STACK_BELOW_REM * 16 - 1}   | ${"stacked"}
    ${EXPANDED_STRIP_STACK_BELOW_REM * 16}       | ${"side-by-side"}
    ${EXPANDED_STRIP_STACK_BELOW_REM * 16 + 200} | ${"side-by-side"}
  `("strip width $width px lays out $expected", ({ width, expected }) => {
    mockWidth = width;
    renderStrip({ verseStep: verseStepState({ previous: stepTarget() }) });
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP)).toHaveAttribute("data-state", expected);
  });

  it("keeps the same row order when stacked", () => {
    mockWidth = 200;
    renderStrip({ pages: pages(1), verseStep: verseStepState({ previous: stepTarget() }) });
    const strip = screen.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP);
    expect(strip).toHaveAttribute("data-state", "stacked");
    // Left column (page controls) comes before the step rows in the DOM, so stacking puts it on top.
    const order = Array.from(strip.querySelectorAll("[data-testid]")).map((element) => element.getAttribute("data-testid"));
    expect(order.indexOf(TEST_ID_LOWER_THIRD_PAGINATION)).toBeLessThan(order.indexOf(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW));
  });
});
