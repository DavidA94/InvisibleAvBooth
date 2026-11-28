import { describe, it, expect, vi, afterEach } from "vitest";
import fc from "fast-check";
import type { CommandResult, LowerThirdCommand } from "@invisible-av-booth/shared";
import { SAVE_FALLBACK_MESSAGE, SAVE_ROW_TIMEOUT_MS, SAVE_TIMEOUT_MESSAGE, runBulkSave } from "./runBulkSave";
import type { BulkSaveCallbacks } from "./runBulkSave";
import type { CompleteRow } from "./bulkScriptureRows";

function completeRow(key: string, verse: number, verseEnd: number | null = null): CompleteRow {
  return { key, bookId: 43, chapter: 3, verse, verseEnd, error: null };
}

function makeQueue(count: number): CompleteRow[] {
  return Array.from({ length: count }, (_, index) => completeRow(`r${index}`, index + 1));
}

function makeCallbacks(
  overrides: Partial<BulkSaveCallbacks> = {},
): BulkSaveCallbacks & { started: string[]; saved: string[]; positions: Array<[number, number]> } {
  const started: string[] = [];
  const saved: string[] = [];
  const positions: Array<[number, number]> = [];
  return {
    started,
    saved,
    positions,
    onRowStart: (row, position, total) => {
      started.push(row.key);
      positions.push([position, total]);
    },
    onRowSaved: (row) => saved.push(row.key),
    isCancelled: () => false,
    ...overrides,
  };
}

const OK: CommandResult = { success: true };

afterEach(() => {
  vi.useRealTimers();
});

describe("runBulkSave", () => {
  it("sends one add-to-library per row, in order, never starting one before the previous resolves", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const sent: LowerThirdCommand[] = [];
    const send = vi.fn(async (command: LowerThirdCommand): Promise<CommandResult> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      sent.push(command);
      await Promise.resolve();
      inFlight--;
      return OK;
    });
    const callbacks = makeCallbacks();
    const result = await runBulkSave(makeQueue(3), send, callbacks);
    expect(result).toEqual({ status: "done" });
    expect(maxInFlight).toBe(1);
    expect(sent.map((command) => (command.type === "add-to-library" ? command.input : null))).toEqual([
      { type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 1 } } },
      { type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 2 } } },
      { type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 3 } } },
    ]);
    expect(callbacks.saved).toEqual(["r0", "r1", "r2"]);
    expect(callbacks.positions).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("includes verseEnd when the row has one", async () => {
    const send = vi.fn().mockResolvedValue(OK);
    await runBulkSave([completeRow("a", 16, 18)], send, makeCallbacks());
    expect(send).toHaveBeenCalledWith({
      type: "add-to-library",
      input: { type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 16, verseEnd: 18 } } },
    });
  });

  it("is done immediately for an empty queue", async () => {
    const send = vi.fn();
    expect(await runBulkSave([], send, makeCallbacks())).toEqual({ status: "done" });
    expect(send).not.toHaveBeenCalled();
  });

  it("stops at the first failure and reports the row and the backend message", async () => {
    const send = vi.fn().mockResolvedValueOnce(OK).mockResolvedValueOnce({ success: false, error: "Item not found" }).mockResolvedValue(OK);
    const callbacks = makeCallbacks();
    const result = await runBulkSave(makeQueue(4), send, callbacks);
    expect(result).toEqual({ status: "failed", key: "r1", message: "Item not found" });
    expect(send).toHaveBeenCalledTimes(2);
    expect(callbacks.saved).toEqual(["r0"]);
  });

  it("falls back to a generic message when the backend sends none", async () => {
    const send = vi.fn().mockResolvedValue({ success: false, error: "" });
    expect(await runBulkSave(makeQueue(1), send, makeCallbacks())).toEqual({ status: "failed", key: "r0", message: SAVE_FALLBACK_MESSAGE });
  });

  it("treats a rejected send as a failure", async () => {
    const send = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await runBulkSave(makeQueue(2), send, makeCallbacks())).toEqual({ status: "failed", key: "r0", message: SAVE_FALLBACK_MESSAGE });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("fails a row that gets no acknowledgement within the limit and ignores a late reply", async () => {
    vi.useFakeTimers();
    let lateResolve: (result: CommandResult) => void = () => undefined;
    const send = vi.fn(
      () =>
        new Promise<CommandResult>((resolve) => {
          lateResolve = resolve;
        }),
    );
    const callbacks = makeCallbacks();
    const pending = runBulkSave(makeQueue(2), send, callbacks);
    await vi.advanceTimersByTimeAsync(SAVE_ROW_TIMEOUT_MS);
    const result = await pending;
    expect(result).toEqual({ status: "failed", key: "r0", message: SAVE_TIMEOUT_MESSAGE });
    lateResolve(OK);
    await vi.runAllTimersAsync();
    expect(callbacks.saved).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not time out a reply that arrives in time and clears the timer", async () => {
    vi.useFakeTimers();
    const send = vi.fn().mockResolvedValue(OK);
    const result = await runBulkSave(makeQueue(2), send, makeCallbacks());
    expect(result).toEqual({ status: "done" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("honors a custom timeout", async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => new Promise<CommandResult>(() => undefined));
    const pending = runBulkSave(makeQueue(1), send, makeCallbacks(), 50);
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toMatchObject({ status: "failed", message: SAVE_TIMEOUT_MESSAGE });
  });

  it("stops before sending the next row once cancelled", async () => {
    let cancelled = false;
    const send = vi.fn(async () => {
      cancelled = true;
      return OK;
    });
    const callbacks = makeCallbacks({ isCancelled: () => cancelled });
    expect(await runBulkSave(makeQueue(3), send, callbacks)).toEqual({ status: "cancelled" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("property: with a failure at any index, exactly the rows up to and including it are sent, in order", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 12 }), fc.option(fc.nat(15), { nil: null }), async (count, failureIndex) => {
        const sentVerses: number[] = [];
        let call = 0;
        const send = async (command: LowerThirdCommand): Promise<CommandResult> => {
          if (command.type === "add-to-library" && command.input.type === "Scripture" && "reference" in command.input.content) {
            sentVerses.push(command.input.content.reference.verse);
          }
          const thisCall = call++;
          return failureIndex !== null && thisCall === failureIndex ? { success: false, error: "no" } : OK;
        };
        await runBulkSave(makeQueue(count), send, makeCallbacks());
        const expectedCount = failureIndex === null ? count : Math.min(failureIndex + 1, count);
        expect(sentVerses).toEqual(Array.from({ length: expectedCount }, (_, index) => index + 1));
      }),
    );
  });
});
