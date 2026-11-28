import { describe, it, expect, vi } from "vitest";
import type { ComponentProps } from "react";
import { render, screen, within, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import selectEvent from "react-select-event";
import "../../test/ionicMocks";
import {
  TEST_ID_BULK_SCRIPTURE_ROW,
  TEST_ID_BULK_SCRIPTURE_ROW_DELETE,
  TEST_ID_BULK_SCRIPTURE_ROW_ERROR,
  TEST_ID_BULK_SCRIPTURE_ROW_REORDER,
  TEST_ID_BULK_SCRIPTURE_ROW_STATUS,
  TEST_ID_SCRIPTURE_BOOK_SELECT,
  TEST_ID_SCRIPTURE_VERSE_END_SELECT,
} from "../../constants/testIds";
import { BulkScriptureRow, getRowState } from "./BulkScriptureRow";
import type { ScriptureReferenceInputHandle } from "../scripture/ScriptureReferenceInput";
import { createBlankRow } from "./bulkScriptureRows";
import type { BulkRow, RowKind } from "./bulkScriptureRows";

type RowProps = ComponentProps<typeof BulkScriptureRow>;

function setup(overrides: Partial<RowProps> = {}) {
  const props: RowProps = {
    row: createBlankRow("a"),
    index: 2,
    kind: "blank" as RowKind,
    isTrailingBlank: false,
    layout: "wide",
    isSaving: false,
    isLocked: false,
    isFocused: false,
    autoFocus: false,
    onPatch: vi.fn(),
    onDelete: vi.fn(),
    onVerseEndChosen: vi.fn(),
    onFocusWithin: vi.fn(),
    onBlurWithin: vi.fn(),
    registerHandle: vi.fn<(handle: ScriptureReferenceInputHandle | null) => void>(),
    ...overrides,
  };
  const view = render(<BulkScriptureRow {...props} />);
  return { props, ...view };
}

function filled(patch: Partial<BulkRow> = {}): BulkRow {
  return { ...createBlankRow("a"), bookId: 43, chapter: 3, verse: 16, ...patch };
}

describe("getRowState", () => {
  it.each`
    kind            | error     | isSaving | isFocused | expected
    ${"blank"}      | ${null}   | ${false} | ${false}  | ${"blank"}
    ${"complete"}   | ${null}   | ${false} | ${false}  | ${"complete"}
    ${"incomplete"} | ${null}   | ${false} | ${false}  | ${"incomplete"}
    ${"incomplete"} | ${null}   | ${false} | ${true}   | ${"incomplete-editing"}
    ${"complete"}   | ${"Oops"} | ${false} | ${false}  | ${"failed"}
    ${"complete"}   | ${"Oops"} | ${false} | ${true}   | ${"failed"}
    ${"complete"}   | ${null}   | ${true}  | ${false}  | ${"saving"}
    ${"complete"}   | ${"Oops"} | ${true}  | ${false}  | ${"saving"}
  `("$kind row, error $error, saving $isSaving, focused $isFocused is $expected", ({ kind, error, isSaving, isFocused, expected }) => {
    expect(getRowState(kind, error, isSaving, isFocused)).toBe(expected);
  });
});

describe("BulkScriptureRow icons", () => {
  it("shows a drag handle and a trash button on a normal row, named by position", () => {
    setup({ row: filled(), kind: "complete" });
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER)).toHaveAttribute("aria-label", "Reorder reference 3");
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).toHaveAttribute("aria-label", "Delete reference 3");
    expect(screen.getByRole("group", { name: "Reference 3" })).toBeInTheDocument();
  });

  it("shows neither on the trailing blank row", () => {
    setup({ isTrailingBlank: true });
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).not.toBeInTheDocument();
  });

  it("puts the trash after the fields in the wide layout", () => {
    setup({ layout: "wide", row: filled(), kind: "complete" });
    const fields = screen.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT);
    const trash = screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE);
    expect(fields.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW)).toHaveClass("bulk-row-wide");
  });

  it("puts the trash on the left, with the handle and before the fields, in the narrow layout", () => {
    setup({ layout: "narrow", row: filled(), kind: "complete" });
    const fields = screen.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT);
    const trash = screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE);
    const handle = screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER);
    expect(fields.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(handle.parentElement).toBe(trash.parentElement);
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW)).toHaveClass("bulk-row-narrow");
    expect(document.querySelector(".scripture-input-stacked")).not.toBeNull();
  });

  it("uses the inline field layout when wide", () => {
    setup({ layout: "wide" });
    expect(document.querySelector(".scripture-input-inline")).not.toBeNull();
  });

  it("calls onDelete when the trash is clicked", async () => {
    const { props } = setup({ row: filled(), kind: "complete" });
    await userEvent.click(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE));
    expect(props.onDelete).toHaveBeenCalledTimes(1);
  });

  it("disables the trash and the selects while locked", () => {
    setup({ row: filled(), kind: "complete", isLocked: true });
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).toBeDisabled();
    const inputs = screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW).querySelectorAll("input");
    expect(inputs.length).toBe(4);
    for (const input of inputs) expect(input).toBeDisabled();
  });
});

describe("BulkScriptureRow state and indicators", () => {
  it.each`
    description                | props                                                                    | state
    ${"blank"}                 | ${{}}                                                                    | ${"blank"}
    ${"complete"}              | ${{ row: filled(), kind: "complete" }}                                   | ${"complete"}
    ${"incomplete, unfocused"} | ${{ row: filled({ verse: null }), kind: "incomplete" }}                  | ${"incomplete"}
    ${"incomplete, focused"}   | ${{ row: filled({ verse: null }), kind: "incomplete", isFocused: true }} | ${"incomplete-editing"}
    ${"failed"}                | ${{ row: filled({ error: "Timed out" }), kind: "complete" }}             | ${"failed"}
    ${"saving"}                | ${{ row: filled(), kind: "complete", isSaving: true }}                   | ${"saving"}
  `("data-state is $state for a $description row", ({ props, state }) => {
    setup(props);
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW)).toHaveAttribute("data-state", state);
  });

  it("shows a warning badge with an accessible name for an unfocused incomplete row, and no message line", () => {
    setup({ row: filled({ verse: null }), kind: "incomplete" });
    expect(within(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS)).getByRole("img", { name: "Reference 3 is incomplete" })).toBeInTheDocument();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).not.toBeInTheDocument();
  });

  it("shows no badge while an incomplete row has focus", () => {
    setup({ row: filled({ verse: null }), kind: "incomplete", isFocused: true });
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS)).not.toBeInTheDocument();
  });

  it("shows no badge on blank or complete rows", () => {
    const { unmount } = setup();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS)).not.toBeInTheDocument();
    unmount();
    setup({ row: filled(), kind: "complete" });
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS)).not.toBeInTheDocument();
  });

  it("shows the failure message and a failed badge even while focused", () => {
    setup({ row: filled({ error: "Item not found" }), kind: "complete", isFocused: true });
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).toHaveTextContent("Item not found");
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).toHaveAttribute("role", "alert");
    expect(screen.getByRole("img", { name: "Reference 3 could not be saved" })).toBeInTheDocument();
  });

  it("shows a spinner badge, not a warning, while saving", () => {
    setup({ row: filled(), kind: "complete", isSaving: true });
    expect(within(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS)).queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_STATUS).querySelector("ion-spinner")).not.toBeNull();
  });

  it("scrolls itself into view when it becomes the row being saved", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { rerender, props } = setup({ row: filled(), kind: "complete" });
      expect(scrollIntoView).not.toHaveBeenCalled();
      rerender(<BulkScriptureRow {...props} isSaving />);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      // jsdom has no scrollIntoView; remove the stub so other tests see the real environment.
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});

describe("BulkScriptureRow focus tracking", () => {
  it("reports focus entering the row", () => {
    const { props } = setup();
    act(() => screen.getByRole("combobox", { description: "Book" }).focus());
    expect(props.onFocusWithin).toHaveBeenCalled();
  });

  it("does not report a blur when focus moves between controls inside the row", () => {
    const { props } = setup();
    const book = screen.getByRole("combobox", { description: "Book" });
    const chapter = screen.getByRole("combobox", { description: "Ch" });
    act(() => book.focus());
    fireEvent.blur(book, { relatedTarget: chapter });
    expect(props.onBlurWithin).not.toHaveBeenCalled();
  });

  it("reports a blur when focus leaves the row", () => {
    const { props } = setup();
    const book = screen.getByRole("combobox", { description: "Book" });
    act(() => book.focus());
    fireEvent.blur(book, { relatedTarget: document.body });
    expect(props.onBlurWithin).toHaveBeenCalledTimes(1);
    fireEvent.blur(book, { relatedTarget: null });
    expect(props.onBlurWithin).toHaveBeenCalledTimes(2);
  });
});

describe("BulkScriptureRow wiring to the scripture input", () => {
  it("registers an input handle that can focus Book", () => {
    const registerHandle = vi.fn<(handle: ScriptureReferenceInputHandle | null) => void>();
    setup({ registerHandle });
    const handle = registerHandle.mock.calls.map(([instance]) => instance).find((instance) => instance !== null);
    expect(handle).toBeDefined();
    act(() => handle?.focusBook());
    expect(screen.getByRole("combobox", { description: "Book" })).toHaveFocus();
  });

  it("reports a Book selection as a patch", async () => {
    const { props } = setup();
    await selectEvent.select(screen.getByRole("combobox", { description: "Book" }), "John", { container: document.body });
    expect(props.onPatch).toHaveBeenCalledWith({ bookId: 43 });
  });

  it("reports an End Verse selection as a patch and as a chosen event", async () => {
    const { props } = setup({ row: filled(), kind: "complete" });
    await selectEvent.select(within(screen.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT)).getByRole("combobox"), "18", { container: document.body });
    expect(props.onPatch).toHaveBeenCalledWith({ verseEnd: 18 });
    expect(props.onVerseEndChosen).toHaveBeenCalledTimes(1);
  });
});
