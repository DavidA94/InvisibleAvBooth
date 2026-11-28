import { describe, it, expect, vi } from "vitest";
import { createRef, useState } from "react";
import type { Ref } from "react";
import { render, screen, act, within } from "@testing-library/react";
import selectEvent from "react-select-event";
import {
  TEST_ID_SCRIPTURE_BOOK_SELECT,
  TEST_ID_SCRIPTURE_CHAPTER_SELECT,
  TEST_ID_SCRIPTURE_VERSE_SELECT,
  TEST_ID_SCRIPTURE_VERSE_END_SELECT,
} from "../../constants/testIds";
import { ScriptureReferenceInput } from "./ScriptureReferenceInput";
import type { ScriptureInputLayout, ScriptureReferenceInputHandle } from "./ScriptureReferenceInput";

/** Controlled harness so selections feed back into the props, as in the real dialogs. */
function Harness({
  layout,
  disabled,
  handleRef,
  onVerseEndChosen,
  initial = { bookId: null, chapter: null, verse: null, verseEnd: null },
  events,
}: {
  layout?: ScriptureInputLayout;
  disabled?: boolean;
  handleRef?: Ref<ScriptureReferenceInputHandle>;
  onVerseEndChosen?: () => void;
  initial?: { bookId: number | null; chapter: number | null; verse: number | null; verseEnd: number | null };
  events?: string[];
}) {
  const [bookId, setBookId] = useState(initial.bookId);
  const [chapter, setChapter] = useState(initial.chapter);
  const [verse, setVerse] = useState(initial.verse);
  const [verseEnd, setVerseEnd] = useState(initial.verseEnd);
  return (
    <ScriptureReferenceInput
      bookId={bookId}
      chapter={chapter}
      verse={verse}
      verseEnd={verseEnd}
      onBookChange={setBookId}
      onChapterChange={setChapter}
      onVerseChange={(value) => {
        events?.push(`verse:${value}`);
        setVerse(value);
      }}
      onVerseEndChange={(value) => {
        events?.push(`end:${value}`);
        setVerseEnd(value);
      }}
      {...(layout ? { layout } : {})}
      {...(disabled ? { disabled } : {})}
      {...(handleRef ? { ref: handleRef } : {})}
      {...(onVerseEndChosen ? { onVerseEndChosen } : {})}
    />
  );
}

const FIELD_IDS = [TEST_ID_SCRIPTURE_BOOK_SELECT, TEST_ID_SCRIPTURE_CHAPTER_SELECT, TEST_ID_SCRIPTURE_VERSE_SELECT, TEST_ID_SCRIPTURE_VERSE_END_SELECT];

function fieldOrder(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[data-testid]"))
    .map((element) => element.getAttribute("data-testid") ?? "")
    .filter((id) => FIELD_IDS.includes(id));
}

describe("ScriptureReferenceInput layouts", () => {
  it("default layout keeps Book on its own line and the numeric fields in the existing row", () => {
    const { container } = render(<Harness />);
    const row = container.querySelector(".manifest-scripture-row");
    expect(row).not.toBeNull();
    expect(Array.from(row!.querySelectorAll("[data-testid]")).map((element) => element.getAttribute("data-testid"))).toEqual(FIELD_IDS.slice(1));
    expect(container.querySelector(".scripture-input-inline, .scripture-input-stacked")).toBeNull();
    expect(screen.getByTestId(TEST_ID_SCRIPTURE_CHAPTER_SELECT)).toHaveClass("fill-remaining");
  });

  it("inline layout puts all four fields in one container, in order, with Book given the wider class", () => {
    const { container } = render(<Harness layout="inline" />);
    const inline = container.querySelector(".scripture-input-inline");
    expect(inline).not.toBeNull();
    expect(fieldOrder(inline as HTMLElement)).toEqual(FIELD_IDS);
    expect(screen.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT)).toHaveClass("scripture-field-book");
    expect(screen.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT)).toHaveClass("scripture-field-number");
  });

  it("stacked layout lists the four fields in order in a column", () => {
    const { container } = render(<Harness layout="stacked" />);
    const stacked = container.querySelector(".scripture-input-stacked");
    expect(stacked).toHaveClass("layout-column");
    expect(fieldOrder(stacked as HTMLElement)).toEqual(FIELD_IDS);
  });

  it("switching layout keeps the same selects mounted so focus is not lost", () => {
    const { container, rerender } = render(
      <ScriptureReferenceInput bookId={null} chapter={null} verse={null} verseEnd={null} {...noopHandlers} layout="inline" />,
    );
    const bookInput = screen.getByRole("combobox", { description: "Book" });
    bookInput.focus();
    rerender(<ScriptureReferenceInput bookId={null} chapter={null} verse={null} verseEnd={null} {...noopHandlers} layout="stacked" />);
    expect(container.querySelector(".scripture-input-stacked")).not.toBeNull();
    expect(screen.getByRole("combobox", { description: "Book" })).toBe(bookInput);
    expect(bookInput).toHaveFocus();
  });
});

const noopHandlers = {
  onBookChange: vi.fn(),
  onChapterChange: vi.fn(),
  onVerseChange: vi.fn(),
  onVerseEndChange: vi.fn(),
};

describe("ScriptureReferenceInput disabled", () => {
  it("disables all four selects", () => {
    const { container } = render(<Harness layout="inline" disabled />);
    // A disabled react-select drops out of the accessibility tree, so query the inputs directly.
    const inputs = container.querySelectorAll("input");
    expect(inputs).toHaveLength(4);
    for (const input of inputs) expect(input).toBeDisabled();
  });

  it("leaves them enabled by default", () => {
    render(<Harness />);
    for (const combobox of screen.getAllByRole("combobox")) expect(combobox).not.toBeDisabled();
  });
});

describe("ScriptureReferenceInput handle", () => {
  it("focusBook focuses the Book select", () => {
    const handle = createRef<ScriptureReferenceInputHandle>();
    render(<Harness handleRef={handle} />);
    act(() => handle.current?.focusBook());
    expect(screen.getByRole("combobox", { description: "Book" })).toHaveFocus();
  });

  it("blur removes focus from whichever select has it", () => {
    const handle = createRef<ScriptureReferenceInputHandle>();
    render(<Harness handleRef={handle} initial={{ bookId: 43, chapter: 3, verse: 16, verseEnd: null }} />);
    const end = screen.getByRole("combobox", { description: "End" });
    end.focus();
    expect(end).toHaveFocus();
    act(() => handle.current?.blur());
    expect(end).not.toHaveFocus();
  });
});

describe("ScriptureReferenceInput onVerseEndChosen", () => {
  it("fires when an End Verse is selected", async () => {
    const chosen = vi.fn();
    render(<Harness onVerseEndChosen={chosen} initial={{ bookId: 43, chapter: 3, verse: 16, verseEnd: null }} />);
    await selectEvent.select(screen.getByRole("combobox", { description: "End" }), "18", { container: document.body });
    expect(chosen).toHaveBeenCalledTimes(1);
  });

  it("fires after an End Verse lower than Verse has been swapped", async () => {
    const events: string[] = [];
    const chosen = vi.fn(() => events.push("chosen"));
    render(<Harness events={events} onVerseEndChosen={chosen} initial={{ bookId: 43, chapter: 3, verse: 16, verseEnd: null }} />);
    await selectEvent.select(screen.getByRole("combobox", { description: "End" }), "10", { container: document.body });
    expect(events).toEqual(["verse:10", "end:16", "chosen"]);
  });

  it("is not fired by other fields", async () => {
    const chosen = vi.fn();
    render(<Harness onVerseEndChosen={chosen} initial={{ bookId: 43, chapter: 3, verse: null, verseEnd: null }} />);
    await selectEvent.select(screen.getByRole("combobox", { description: "Verse" }), "16", { container: document.body });
    expect(chosen).not.toHaveBeenCalled();
  });

  // Last on purpose: react-select-event's clearFirst leaves state behind that hides later renders from role queries.
  it("fires when End Verse is cleared", async () => {
    const chosen = vi.fn();
    render(<Harness onVerseEndChosen={chosen} initial={{ bookId: 43, chapter: 3, verse: 16, verseEnd: 18 }} />);
    selectEvent.clearFirst(within(screen.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT)).getByRole("combobox"));
    await vi.waitFor(() => expect(chosen).toHaveBeenCalledTimes(1));
  });
});
