import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ChangeEvent, Ref } from "react";
import { render, screen, within, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CommandResult, LowerThirdCommand } from "@invisible-av-booth/shared";
import "../../test/ionicMocks";
import {
  TEST_ID_BULK_SCRIPTURE_CANCEL,
  TEST_ID_BULK_SCRIPTURE_DIALOG,
  TEST_ID_BULK_SCRIPTURE_HINT,
  TEST_ID_BULK_SCRIPTURE_PROGRESS,
  TEST_ID_BULK_SCRIPTURE_ROW,
  TEST_ID_BULK_SCRIPTURE_ROW_DELETE,
  TEST_ID_BULK_SCRIPTURE_ROW_ERROR,
  TEST_ID_BULK_SCRIPTURE_ROW_REORDER,
  TEST_ID_BULK_SCRIPTURE_ROWS,
  TEST_ID_BULK_SCRIPTURE_SAVE,
  TEST_ID_CONFIRMATION_BODY,
  TEST_ID_CONFIRMATION_CANCEL_BUTTON,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
  TEST_ID_MODAL_BACKDROP,
} from "../../constants/testIds";
import { BulkScriptureDialog } from "./BulkScriptureDialog";

const environment = vi.hoisted(() => ({ width: 0 }));

vi.mock("../../hooks/useResizeObserver", () => ({ useResizeObserver: () => environment.width }));
vi.mock("../../logger", () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/**
 * Stand-in for the real ScriptureReferenceInput. react-select is exercised in its own tests and in the row
 * tests; here the dialog's behavior is the subject, so each field is a button or input that applies a known
 * value through the same callbacks the real input uses.
 */
vi.mock("../scripture/ScriptureReferenceInput", async () => {
  const React = await import("react");
  type Props = {
    bookId: number | null;
    chapter: number | null;
    verse: number | null;
    verseEnd: number | null;
    onBookChange: (value: number | null) => void;
    onChapterChange: (value: number | null) => void;
    onVerseChange: (value: number | null) => void;
    onVerseEndChange: (value: number | null) => void;
    onVerseEndChosen?: () => void;
    disabled?: boolean;
    layout?: string;
    autoFocus?: boolean;
    ref?: Ref<{ focusBook: () => void; blur: () => void }>;
  };
  function FakeScriptureInput(props: Props) {
    const inputRef = React.useRef<HTMLInputElement>(null);
    React.useImperativeHandle(props.ref, () => ({ focusBook: () => inputRef.current?.focus(), blur: () => inputRef.current?.blur() }), []);
    const h = React.createElement;
    return h(
      "div",
      { "data-layout": props.layout, "data-autofocus": String(Boolean(props.autoFocus)) },
      h("input", { ref: inputRef, "data-testid": "fake-book-input", disabled: props.disabled }),
      h("button", { "data-testid": "fake-book", disabled: props.disabled, onClick: () => props.onBookChange(43) }, "book"),
      h("button", { "data-testid": "fake-chapter", disabled: props.disabled, onClick: () => props.onChapterChange(3) }, "chapter"),
      h("input", {
        "data-testid": "fake-verse",
        type: "number",
        disabled: props.disabled,
        value: props.verse ?? "",
        onChange: (event: ChangeEvent<HTMLInputElement>) => props.onVerseChange(event.target.value === "" ? null : Number(event.target.value)),
      }),
      h(
        "button",
        {
          "data-testid": "fake-end",
          disabled: props.disabled,
          onClick: () => {
            props.onVerseEndChange(18);
            props.onVerseEndChosen?.();
          },
        },
        "end",
      ),
      h(
        "button",
        {
          "data-testid": "fake-clear",
          disabled: props.disabled,
          onClick: () => {
            props.onBookChange(null);
            props.onChapterChange(null);
            props.onVerseChange(null);
            props.onVerseEndChange(null);
          },
        },
        "clear",
      ),
      h("span", { "data-testid": "fake-summary" }, `${props.bookId ?? "-"}:${props.chapter ?? "-"}:${props.verse ?? "-"}:${props.verseEnd ?? "-"}`),
    );
  }
  return { ScriptureReferenceInput: FakeScriptureInput };
});

const OK: CommandResult = { success: true };

function rows(): HTMLElement[] {
  return screen.queryAllByTestId(TEST_ID_BULK_SCRIPTURE_ROW);
}

function summaries(): string[] {
  return rows().map((row) => within(row).getByTestId("fake-summary").textContent ?? "");
}

function states(): string[] {
  return rows().map((row) => row.getAttribute("data-state") ?? "");
}

/** Makes row `index` complete with the given verse (book 43, chapter 3). */
async function fillRow(index: number, verse: number): Promise<void> {
  const row = rows()[index]!;
  await userEvent.click(within(row).getByTestId("fake-book"));
  await userEvent.click(within(row).getByTestId("fake-chapter"));
  fireEvent.change(within(rows()[index]!).getByTestId("fake-verse"), { target: { value: String(verse) } });
}

function deferred(): { promise: Promise<CommandResult>; resolve: (result: CommandResult) => void } {
  let resolve: (result: CommandResult) => void = () => undefined;
  const promise = new Promise<CommandResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(sendCommand: (command: LowerThirdCommand) => Promise<CommandResult> = vi.fn().mockResolvedValue(OK)) {
  const onClose = vi.fn();
  const view = render(
    <div>
      <button data-testid="outside">elsewhere</button>
      <BulkScriptureDialog sendCommand={sendCommand} onClose={onClose} />
    </div>,
  );
  return { onClose, sendCommand, ...view };
}

const saveButton = (): HTMLElement => screen.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE);
const cancelButton = (): HTMLElement => screen.getByTestId(TEST_ID_BULK_SCRIPTURE_CANCEL);

beforeEach(() => {
  environment.width = 0;
});

describe("BulkScriptureDialog structure", () => {
  it("opens with one blank row, the first row's Book auto-focused, and no auto-dismiss or Go Live controls", () => {
    setup();
    expect(states()).toEqual(["blank"]);
    expect(within(rows()[0]!).getByTestId("fake-book-input").closest("[data-autofocus]")).toHaveAttribute("data-autofocus", "true");
    expect(screen.getByText("Add Bulk Scripture")).toBeInTheDocument();
    expect(screen.queryByText(/auto-dismiss/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/go live/i)).not.toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveAttribute("data-state", "idle");
  });

  it.each`
    width  | rowClass             | inputLayout
    ${0}   | ${"bulk-row-narrow"} | ${"stacked"}
    ${300} | ${"bulk-row-narrow"} | ${"stacked"}
    ${620} | ${"bulk-row-narrow"} | ${"stacked"}
    ${700} | ${"bulk-row-wide"}   | ${"inline"}
  `("at a measured width of $width px (threshold is 39rem, 624px at the test root size) rows use $rowClass", ({ width, rowClass, inputLayout }) => {
    environment.width = width;
    setup();
    expect(rows()[0]).toHaveClass(rowClass);
    expect(within(rows()[0]!).getByTestId("fake-book-input").closest("[data-layout]")).toHaveAttribute("data-layout", inputLayout);
  });

  it("the first row's handle and trash are absent because it is the trailing blank row", () => {
    setup();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).not.toBeInTheDocument();
  });
});

describe("BulkScriptureDialog trailing blank row", () => {
  it("appends a blank row as soon as the last row gets any value, without stealing focus", async () => {
    setup();
    await userEvent.click(within(rows()[0]!).getByTestId("fake-book"));
    expect(states()[1]).toBe("blank");
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).not.toBe(within(rows()[1]!).getByTestId("fake-book-input"));
  });

  it("ignores a blank row in the middle on save and does not remove it", async () => {
    const { sendCommand } = setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(within(rows()[1]!).getByTestId("fake-clear"));
    expect(states()).toEqual(["complete", "blank", "blank"]);
    await userEvent.click(saveButton());
    await waitFor(() => expect(sendCommand).toHaveBeenCalledTimes(1));
  });
});

describe("BulkScriptureDialog delete and reorder", () => {
  it("deletes a row and keeps a trailing blank row", async () => {
    setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    expect(summaries()).toEqual(["43:3:1:-", "43:3:2:-", "-:-:-:-"]);
    await userEvent.click(within(rows()[0]!).getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE));
    expect(summaries()).toEqual(["43:3:2:-", "-:-:-:-"]);
  });

  function reorder(from: number, to: number): { complete: ReturnType<typeof vi.fn> } {
    const complete = vi.fn();
    act(() => {
      screen.getByTestId(TEST_ID_BULK_SCRIPTURE_ROWS).dispatchEvent(new CustomEvent("ionItemReorder", { detail: { from, to, complete } }));
    });
    return { complete };
  }

  it("reorders rows from the drag event and completes the gesture without an argument", async () => {
    setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    const { complete } = reorder(0, 1);
    expect(summaries()).toEqual(["43:3:2:-", "43:3:1:-", "-:-:-:-"]);
    expect(complete).toHaveBeenCalledWith();
  });

  it("clamps a drop below the trailing blank row to the slot above it", async () => {
    setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    reorder(0, 2);
    expect(summaries()).toEqual(["43:3:2:-", "43:3:1:-", "-:-:-:-"]);
  });
});

describe("BulkScriptureDialog validation", () => {
  it("disables Save with no complete rows and enables it with complete rows plus a blank row", async () => {
    setup();
    expect(saveButton()).toBeDisabled();
    await fillRow(0, 1);
    expect(saveButton()).toBeEnabled();
  });

  it("blocks Save for an incomplete row; the hint appears only after focus leaves it", async () => {
    setup();
    await fillRow(0, 1);
    await userEvent.click(within(rows()[1]!).getByTestId("fake-book"));
    expect(states()[1]).toBe("incomplete-editing");
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_HINT)).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("outside"));
    expect(states()[1]).toBe("incomplete");
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_HINT)).toHaveTextContent("1 row needs attention");
    expect(saveButton()).toBeDisabled();
  });

  it("pluralizes the hint and counts only rows that are not focused", async () => {
    setup();
    await userEvent.click(within(rows()[0]!).getByTestId("fake-book"));
    await userEvent.click(within(rows()[1]!).getByTestId("fake-book"));
    await userEvent.click(screen.getByTestId("outside"));
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_HINT)).toHaveTextContent("2 rows need attention");
  });

  it("clears the hint and re-enables Save once the incomplete row is fixed", async () => {
    setup();
    await userEvent.click(within(rows()[0]!).getByTestId("fake-book"));
    await userEvent.click(screen.getByTestId("outside"));
    await userEvent.click(within(rows()[0]!).getByTestId("fake-chapter"));
    fireEvent.change(within(rows()[0]!).getByTestId("fake-verse"), { target: { value: "5" } });
    await userEvent.click(screen.getByTestId("outside"));
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_HINT)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });
});

describe("BulkScriptureDialog cancel guard", () => {
  it.each`
    description                | filledRows
    ${"no references entered"} | ${0}
    ${"one reference entered"} | ${1}
  `("closes immediately with $description", async ({ filledRows }) => {
    const { onClose } = setup();
    for (let index = 0; index < filledRows; index++) await fillRow(index, index + 1);
    await userEvent.click(cancelButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(TEST_ID_CONFIRMATION_BODY)).not.toBeInTheDocument();
  });

  it("asks first with two references, and Keep editing returns with everything intact", async () => {
    const { onClose } = setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(cancelButton());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard 2 references?")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CANCEL_BUTTON));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId(TEST_ID_CONFIRMATION_BODY)).not.toBeInTheDocument();
    expect(summaries()).toEqual(["43:3:1:-", "43:3:2:-", "-:-:-:-"]);
  });

  it("closes both modals on Discard", async () => {
    const { onClose } = setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(cancelButton());
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("counts incomplete rows too", async () => {
    setup();
    await userEvent.click(within(rows()[0]!).getByTestId("fake-book"));
    await userEvent.click(within(rows()[1]!).getByTestId("fake-book"));
    await userEvent.click(cancelButton());
    expect(screen.getByText("Discard 2 references?")).toBeInTheDocument();
  });

  it("guards a backdrop tap and the Escape key the same way", async () => {
    const { onClose } = setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    fireEvent.click(screen.getAllByTestId(TEST_ID_MODAL_BACKDROP)[0]!);
    expect(screen.getByText("Discard 2 references?")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CANCEL_BUTTON));
    fireEvent.keyDown(screen.getAllByTestId(TEST_ID_MODAL_BACKDROP)[0]!, { key: "Escape" });
    expect(screen.getByText("Discard 2 references?")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("BulkScriptureDialog End Verse focus", () => {
  it("moves focus to the next row's Book when it is empty", async () => {
    setup();
    await fillRow(0, 1);
    fireEvent.click(within(rows()[0]!).getByTestId("fake-end"));
    expect(within(rows()[1]!).getByTestId("fake-book-input")).toHaveFocus();
  });

  it("closes the keyboard (blurs) when the next row already has a Book", async () => {
    setup();
    await fillRow(0, 1);
    await fillRow(1, 2);
    const firstInput = within(rows()[0]!).getByTestId("fake-book-input");
    act(() => firstInput.focus());
    fireEvent.click(within(rows()[0]!).getByTestId("fake-end"));
    expect(firstInput).not.toHaveFocus();
    expect(within(rows()[1]!).getByTestId("fake-book-input")).not.toHaveFocus();
  });

  it("blurs when the row is the last one", async () => {
    setup();
    const lastInput = within(rows()[0]!).getByTestId("fake-book-input");
    act(() => lastInput.focus());
    fireEvent.click(within(rows()[0]!).getByTestId("fake-end"));
    expect(lastInput).not.toHaveFocus();
  });
});

describe("BulkScriptureDialog save", () => {
  it("sends rows in order, shows progress, locks controls, removes rows as they succeed, then closes", async () => {
    const first = deferred();
    const second = deferred();
    const sendCommand = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { onClose } = setup(sendCommand);
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(saveButton());

    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_PROGRESS)).toHaveTextContent("Saving 1 of 2…");
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveAttribute("data-state", "saving");
    expect(states().slice(0, 2)).toEqual(["saving", "complete"]);
    expect(saveButton()).toBeDisabled();
    expect(cancelButton()).toBeDisabled();
    expect(within(rows()[0]!).getByTestId("fake-book")).toBeDisabled();
    expect(within(rows()[0]!).getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).toBeDisabled();
    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(sendCommand).toHaveBeenLastCalledWith({
      type: "add-to-library",
      input: { type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 1 } } },
    });

    await act(async () => first.resolve(OK));
    expect(summaries()).toEqual(["43:3:2:-", "-:-:-:-"]);
    expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_PROGRESS)).toHaveTextContent("Saving 2 of 2…");
    expect(sendCommand).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => second.resolve(OK));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores a backdrop tap and Escape while saving", async () => {
    const pending = deferred();
    const { onClose } = setup(vi.fn().mockReturnValue(pending.promise));
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(saveButton());
    fireEvent.click(screen.getAllByTestId(TEST_ID_MODAL_BACKDROP)[0]!);
    fireEvent.keyDown(screen.getAllByTestId(TEST_ID_MODAL_BACKDROP)[0]!, { key: "Escape" });
    expect(screen.queryByTestId(TEST_ID_CONFIRMATION_BODY)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => pending.resolve(OK));
  });

  it("stops at the first failure, keeps the rest in order, shows the message, and unlocks everything", async () => {
    const sendCommand = vi.fn().mockResolvedValueOnce(OK).mockResolvedValueOnce({ success: false, error: "Item not found" }).mockResolvedValue(OK);
    const { onClose } = setup(sendCommand);
    await fillRow(0, 1);
    await fillRow(1, 2);
    await fillRow(2, 3);
    await userEvent.click(saveButton());

    await waitFor(() => expect(screen.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveAttribute("data-state", "idle"));
    expect(sendCommand).toHaveBeenCalledTimes(2);
    expect(summaries()).toEqual(["43:3:2:-", "43:3:3:-", "-:-:-:-"]);
    expect(states()).toEqual(["failed", "complete", "blank"]);
    expect(within(rows()[0]!).getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).toHaveTextContent("Item not found");
    expect(onClose).not.toHaveBeenCalled();

    expect(saveButton()).toBeEnabled();
    expect(cancelButton()).toBeEnabled();
    expect(within(rows()[1]!).getByTestId("fake-book")).toBeEnabled();
    expect(within(rows()[0]!).getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE)).toBeEnabled();
  });

  it("Save after a failure resumes from the failed row and clears its message", async () => {
    const sendCommand = vi.fn().mockResolvedValueOnce({ success: false, error: "Timed out" }).mockResolvedValue(OK);
    const { onClose } = setup(sendCommand);
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(saveButton());
    await waitFor(() => expect(states()[0]).toBe("failed"));

    await userEvent.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sendCommand).toHaveBeenCalledTimes(3);
    expect(
      sendCommand.mock.calls.map(([command]) => (command as { input: { content: { reference: { verse: number } } } }).input.content.reference.verse),
    ).toEqual([1, 1, 2]);
  });

  it("editing a failed row clears its message", async () => {
    setup(vi.fn().mockResolvedValue({ success: false, error: "Nope" }));
    await fillRow(0, 1);
    await userEvent.click(saveButton());
    await waitFor(() => expect(states()[0]).toBe("failed"));
    fireEvent.change(within(rows()[0]!).getByTestId("fake-verse"), { target: { value: "9" } });
    expect(states()[0]).toBe("complete");
    expect(screen.queryByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).not.toBeInTheDocument();
  });

  it("guards the leftover rows after a failure when cancelling", async () => {
    setup(vi.fn().mockResolvedValue({ success: false, error: "Nope" }));
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(saveButton());
    await waitFor(() => expect(states()[0]).toBe("failed"));
    await userEvent.click(cancelButton());
    expect(screen.getByText("Discard 2 references?")).toBeInTheDocument();
  });

  it("sends nothing further once the dialog unmounts mid-save", async () => {
    const first = deferred();
    const sendCommand = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(OK);
    const { unmount } = setup(sendCommand);
    await fillRow(0, 1);
    await fillRow(1, 2);
    await userEvent.click(saveButton());
    unmount();
    await act(async () => first.resolve(OK));
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it("does not send anything when Save is pressed with no complete rows", async () => {
    const { sendCommand } = setup();
    fireEvent.click(saveButton());
    expect(sendCommand).not.toHaveBeenCalled();
  });
});
