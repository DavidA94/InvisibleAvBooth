import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { VerseStepRow } from "./VerseStepRow";
import { stepTarget } from "../../test/verseStepFixtures";
import { TEST_ID_LOWER_THIRD_STEP_NEXT_ROW, TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW } from "../../constants/testIds";

describe("VerseStepRow", () => {
  it("shows the arrow, the reference and the first words, and sends its direction when tapped", () => {
    const onStep = vi.fn();
    render(<VerseStepRow direction="next" target={stepTarget()} disabled={false} onStep={onStep} />);

    const row = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW);
    expect(row).toHaveTextContent("▶");
    expect(row).toHaveTextContent("John 3:15");
    expect(row).toHaveTextContent("That whosoever believeth");
    expect(row).toHaveAttribute("data-state", "available");
    fireEvent.click(row);
    expect(onStep).toHaveBeenCalledWith("next");
  });

  it("uses the backward arrow and the previous test id for a previous step", () => {
    render(<VerseStepRow direction="previous" target={stepTarget()} disabled={false} onStep={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toHaveTextContent("◀");
  });

  it.each`
    crossesChapter | crossesBook | expectedTag      | expectedName
    ${false}       | ${false}    | ${null}          | ${"Next verse: John 3:15"}
    ${true}        | ${false}    | ${"New chapter"} | ${"Next verse: John 3:15, new chapter"}
    ${true}        | ${true}     | ${"New book"}    | ${"Next verse: John 3:15, new book"}
  `("tags a jump (chapter=$crossesChapter book=$crossesBook) and names it for screen readers", ({ crossesChapter, crossesBook, expectedTag, expectedName }) => {
    render(<VerseStepRow direction="next" target={stepTarget({ crossesChapter, crossesBook })} disabled={false} onStep={vi.fn()} />);
    const row = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW);
    if (expectedTag) expect(row).toHaveTextContent(expectedTag);
    else expect(row).not.toHaveTextContent(/new (chapter|book)/i);
    expect(screen.getByRole("button", { name: expectedName })).toBe(row);
  });

  it("always includes the book and chapter, never a bare verse number", () => {
    render(
      <VerseStepRow
        direction="next"
        target={stepTarget({ reference: { bookId: 2, chapter: 1, verse: 1 }, crossesBook: true, crossesChapter: true })}
        disabled={false}
        onStep={vi.fn()}
      />,
    );
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toHaveTextContent("Exodus 1:1");
  });

  it("labels a Psalm title as a title", () => {
    render(<VerseStepRow direction="previous" target={stepTarget({ reference: { bookId: 19, chapter: 3, verse: 0 } })} disabled={false} onStep={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toHaveTextContent("Psalms 3 (title)");
  });

  it("describes a return row by the planned page it goes back to", () => {
    render(
      <VerseStepRow
        direction="next"
        target={stepTarget({ kind: "return", reference: { bookId: 43, chapter: 3, verse: 1, verseEnd: 2 }, hintText: "There was a man" })}
        disabled={false}
        onStep={vi.fn()}
      />,
    );
    const row = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW);
    expect(row).toHaveTextContent("Back to John 3:1-2");
    expect(row).toHaveTextContent("There was a man");
    expect(screen.getByRole("button", { name: "Return to planned verses: John 3:1-2" })).toBe(row);
  });

  it("is disabled, and does not send, while locked", () => {
    const onStep = vi.fn();
    render(<VerseStepRow direction="next" target={stepTarget()} disabled onStep={onStep} />);
    const row = screen.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW);
    expect(row).toBeDisabled();
    expect(row).toHaveAttribute("data-state", "disabled");
    fireEvent.click(row);
    expect(onStep).not.toHaveBeenCalled();
  });
});
