import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  classifyRow,
  countNonBlank,
  createBlankRow,
  decideEndVerseFocus,
  deleteRow,
  ensureTrailingBlank,
  getSaveQueue,
  isCompleteRow,
  moveRow,
  patchRow,
  removeSavedRow,
  setRowError,
  toAddInput,
} from "./bulkScriptureRows";
import type { BulkRow, BulkRowPatch } from "./bulkScriptureRows";

function makeKeys(): () => string {
  let counter = 100;
  return () => `new-${counter++}`;
}

function row(key: string, patch: BulkRowPatch = {}): BulkRow {
  return { ...createBlankRow(key), ...patch };
}

const FULL: BulkRowPatch = { bookId: 43, chapter: 3, verse: 16 };

function keysOf(rows: BulkRow[]): string[] {
  return rows.map((entry) => entry.key);
}

describe("classifyRow", () => {
  it.each`
    description               | patch                                   | expected
    ${"nothing set"}          | ${{}}                                   | ${"blank"}
    ${"book only"}            | ${{ bookId: 1 }}                        | ${"incomplete"}
    ${"book and chapter"}     | ${{ bookId: 1, chapter: 1 }}            | ${"incomplete"}
    ${"end verse only"}       | ${{ verseEnd: 5 }}                      | ${"incomplete"}
    ${"book, chapter, verse"} | ${FULL}                                 | ${"complete"}
    ${"with end verse"}       | ${{ ...FULL, verseEnd: 18 }}            | ${"complete"}
    ${"verse zero"}           | ${{ bookId: 19, chapter: 3, verse: 0 }} | ${"complete"}
    ${"verse without book"}   | ${{ chapter: 3, verse: 16 }}            | ${"incomplete"}
  `("$description is $expected", ({ patch, expected }) => {
    expect(classifyRow(row("a", patch))).toBe(expected);
  });

  it("isCompleteRow narrows only complete rows", () => {
    expect(isCompleteRow(row("a", FULL))).toBe(true);
    expect(isCompleteRow(row("a", { bookId: 1 }))).toBe(false);
  });
});

describe("ensureTrailingBlank", () => {
  it("appends a blank row to an empty list", () => {
    const result = ensureTrailingBlank([], makeKeys());
    expect(result).toHaveLength(1);
    expect(classifyRow(result[0]!)).toBe("blank");
  });

  it("appends when the last row has anything set", () => {
    const result = ensureTrailingBlank([row("a", { bookId: 1 })], makeKeys());
    expect(keysOf(result)).toEqual(["a", "new-100"]);
  });

  it("returns the same array when the last row is blank", () => {
    const rows = [row("a", FULL), row("b")];
    expect(ensureTrailingBlank(rows, makeKeys())).toBe(rows);
  });

  it("never removes rows, including blank rows in the middle or several at the end", () => {
    const rows = [row("a"), row("b", FULL), row("c"), row("d")];
    expect(ensureTrailingBlank(rows, makeKeys())).toBe(rows);
  });
});

describe("patchRow", () => {
  it("merges the patch, clears the error, and appends a blank row once the last row is touched", () => {
    const rows = [{ ...row("a"), error: "Could not save" }];
    const result = patchRow(rows, "a", { bookId: 5 }, makeKeys());
    expect(result[0]).toMatchObject({ key: "a", bookId: 5, error: null });
    expect(keysOf(result)).toEqual(["a", "new-100"]);
  });

  it("successive patches from one cascade accumulate", () => {
    const nextKey = makeKeys();
    let rows = [row("a", { bookId: 1, chapter: 2, verse: 3 })];
    rows = patchRow(rows, "a", { bookId: 4 }, nextKey);
    rows = patchRow(rows, "a", { chapter: null }, nextKey);
    rows = patchRow(rows, "a", { verse: null }, nextKey);
    expect(rows[0]).toMatchObject({ bookId: 4, chapter: null, verse: null });
  });

  it("does not append when editing a row that is not last", () => {
    const rows = [row("a"), row("b")];
    expect(keysOf(patchRow(rows, "a", { bookId: 1 }, makeKeys()))).toEqual(["a", "b"]);
  });

  it("leaves other rows untouched", () => {
    const other = { ...row("b", FULL), error: "x" };
    const result = patchRow([row("a"), other, row("c")], "a", { bookId: 1 }, makeKeys());
    expect(result[1]).toBe(other);
  });
});

describe("moveRow", () => {
  const list = (): BulkRow[] => [row("a", FULL), row("b", FULL), row("c", FULL), row("blank")];

  it.each`
    description                           | from | to    | expected
    ${"down one"}                         | ${0} | ${1}  | ${["b", "a", "c", "blank"]}
    ${"up one"}                           | ${2} | ${1}  | ${["a", "c", "b", "blank"]}
    ${"to the last non-blank slot"}       | ${0} | ${2}  | ${["b", "c", "a", "blank"]}
    ${"below the trailing blank row"}     | ${0} | ${3}  | ${["b", "c", "a", "blank"]}
    ${"far below the trailing blank row"} | ${0} | ${9}  | ${["b", "c", "a", "blank"]}
    ${"from the trailing blank row"}      | ${3} | ${0}  | ${["a", "b", "c", "blank"]}
    ${"same position"}                    | ${1} | ${1}  | ${["a", "b", "c", "blank"]}
    ${"from out of range"}                | ${9} | ${0}  | ${["a", "b", "c", "blank"]}
    ${"negative target"}                  | ${1} | ${-1} | ${["a", "b", "c", "blank"]}
  `("$description", ({ from, to, expected }) => {
    expect(keysOf(moveRow(list(), from, to, makeKeys()))).toEqual(expected);
  });

  it("a row clamped to its own position is a no-op", () => {
    const rows = [row("a", FULL), row("blank")];
    expect(moveRow(rows, 0, 1, makeKeys())).toBe(rows);
  });

  it("allows moving to the last slot when the list has no trailing blank row", () => {
    const rows = [row("a", FULL), row("b", FULL)];
    // The invariant then appends a blank row.
    expect(keysOf(moveRow(rows, 0, 1, makeKeys()))).toEqual(["b", "a", "new-100"]);
  });

  it("a blank row in the middle can be moved", () => {
    const rows = [row("a", FULL), row("mid"), row("b", FULL), row("blank")];
    expect(keysOf(moveRow(rows, 1, 2, makeKeys()))).toEqual(["a", "b", "mid", "blank"]);
  });
});

describe("deleteRow", () => {
  it("removes a row and keeps a trailing blank row", () => {
    const rows = [row("a", FULL), row("b", FULL), row("blank")];
    expect(keysOf(deleteRow(rows, "a", makeKeys()))).toEqual(["b", "blank"]);
  });

  it("does nothing for the trailing blank row", () => {
    const rows = [row("a", FULL), row("blank")];
    expect(deleteRow(rows, "blank", makeKeys())).toBe(rows);
  });

  it("does nothing for an unknown key", () => {
    const rows = [row("a", FULL), row("blank")];
    expect(deleteRow(rows, "zzz", makeKeys())).toBe(rows);
  });

  it("re-adds a blank row when the deleted row left the list ending in a filled one", () => {
    const rows = [row("a", FULL), row("b", FULL), row("blank")];
    // Only reachable through a list that already lacked a trailing blank row, but the invariant must still hold.
    const withoutBlank = rows.slice(0, 2);
    expect(keysOf(deleteRow(withoutBlank, "a", makeKeys()))).toEqual(["b", "new-100"]);
  });
});

describe("removeSavedRow", () => {
  it("removes the row and keeps the trailing blank row", () => {
    const rows = [row("a", FULL), row("b", FULL), row("blank")];
    expect(keysOf(removeSavedRow(rows, "a", makeKeys()))).toEqual(["b", "blank"]);
  });
});

describe("setRowError", () => {
  it("sets the error on one row only", () => {
    const result = setRowError([row("a", FULL), row("b", FULL)], "b", "Timed out");
    expect(result.map((entry) => entry.error)).toEqual([null, "Timed out"]);
  });
});

describe("decideEndVerseFocus", () => {
  it.each`
    description                      | rows                                                   | key      | expected
    ${"next row blank"}              | ${[row("a", FULL), row("b")]}                          | ${"a"}   | ${{ action: "focus-book", key: "b" }}
    ${"next row has a book"}         | ${[row("a", FULL), row("b", { bookId: 1 }), row("c")]} | ${"a"}   | ${{ action: "blur" }}
    ${"next row complete"}           | ${[row("a", FULL), row("b", FULL), row("c")]}          | ${"a"}   | ${{ action: "blur" }}
    ${"no next row"}                 | ${[row("a", FULL)]}                                    | ${"a"}   | ${{ action: "blur" }}
    ${"unknown key"}                 | ${[row("a", FULL), row("b")]}                          | ${"zzz"} | ${{ action: "blur" }}
    ${"next row has only End Verse"} | ${[row("a", FULL), row("b", { verseEnd: 4 })]}         | ${"a"}   | ${{ action: "focus-book", key: "b" }}
  `("$description", ({ rows, key, expected }) => {
    expect(decideEndVerseFocus(rows, key)).toEqual(expected);
  });
});

describe("countNonBlank, getSaveQueue, toAddInput", () => {
  const rows = [row("a", FULL), row("b"), row("c", { bookId: 2 }), row("d", { ...FULL, verseEnd: 18 }), row("e")];

  it("counts complete and incomplete rows but not blank rows", () => {
    expect(countNonBlank(rows)).toBe(3);
  });

  it("queues only complete rows, in list order", () => {
    expect(keysOf(getSaveQueue(rows))).toEqual(["a", "d"]);
  });

  it("builds an add input without verseEnd or autoDismissMs when End Verse is empty", () => {
    expect(toAddInput(getSaveQueue(rows)[0]!)).toEqual({ type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 16 } } });
  });

  it("includes verseEnd when set", () => {
    expect(toAddInput(getSaveQueue(rows)[1]!)).toEqual({ type: "Scripture", content: { reference: { bookId: 43, chapter: 3, verse: 16, verseEnd: 18 } } });
  });

  it("treats verse 0 as set", () => {
    const [psalm] = getSaveQueue([row("p", { bookId: 19, chapter: 3, verse: 0 })]);
    expect(toAddInput(psalm!).content).toEqual({ reference: { bookId: 19, chapter: 3, verse: 0 } });
  });
});

describe("property: the list always ends in a blank row", () => {
  type Operation = { kind: "patch"; index: number; patch: BulkRowPatch } | { kind: "move"; from: number; to: number } | { kind: "delete"; index: number };

  const fieldValue = fc.option(fc.integer({ min: 0, max: 30 }), { nil: null });
  const patchArbitrary = fc.record({ bookId: fieldValue, chapter: fieldValue, verse: fieldValue, verseEnd: fieldValue }, { requiredKeys: [] });
  const operationArbitrary: fc.Arbitrary<Operation> = fc.oneof(
    fc.record({ kind: fc.constant("patch" as const), index: fc.nat(20), patch: patchArbitrary }),
    fc.record({ kind: fc.constant("move" as const), from: fc.nat(20), to: fc.integer({ min: -2, max: 25 }) }),
    fc.record({ kind: fc.constant("delete" as const), index: fc.nat(20) }),
  );

  it("holds after any sequence of edits, reorders, and deletes", () => {
    fc.assert(
      fc.property(fc.array(operationArbitrary, { maxLength: 40 }), (operations) => {
        const nextKey = makeKeys();
        let rows = ensureTrailingBlank([], nextKey);
        for (const operation of operations) {
          const target = rows[operation.kind === "move" ? operation.from % rows.length : operation.index % rows.length]!;
          if (operation.kind === "patch") rows = patchRow(rows, target.key, operation.patch, nextKey);
          else if (operation.kind === "move") rows = moveRow(rows, operation.from % rows.length, operation.to, nextKey);
          else rows = deleteRow(rows, target.key, nextKey);
          expect(classifyRow(rows[rows.length - 1]!)).toBe("blank");
          expect(new Set(keysOf(rows)).size).toBe(rows.length);
        }
      }),
    );
  });

  it("never lets a row land below the trailing blank row", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.nat(20), fc.nat(20), (count, fromRaw, toRaw) => {
        const filled = Array.from({ length: count }, (_, index) => row(`r${index}`, FULL));
        const rows = [...filled, row("blank")];
        const result = moveRow(rows, fromRaw % count, toRaw, makeKeys());
        expect(result[result.length - 1]!.key).toBe("blank");
        expect(result).toHaveLength(rows.length);
      }),
    );
  });
});
