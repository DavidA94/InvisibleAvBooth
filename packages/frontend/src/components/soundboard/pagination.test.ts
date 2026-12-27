import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { computePaginationLayout, channelsForPage, rangeLabel, gridColumnsForWidth, stripsThatFit, FALLBACK_STRIP_NEED_REM } from "./pagination";

const ROOT = 16;
/** Content width (rem) of a widget that is `columns` grid columns wide: 8rem per column, less one gap and the widget padding. */
const widgetWidthRem = (columns: number): number => columns * 8 - 0.75 - 1.5;
const widthPx = (columns: number): number => widgetWidthRem(columns) * ROOT;

describe("gridColumnsForWidth", () => {
  it.each([3, 4, 5, 6, 7, 8, 11])("a widget %i columns wide spans %i columns", (columns) => {
    expect(gridColumnsForWidth(widgetWidthRem(columns))).toBe(columns);
  });

  it("tolerates sub-pixel rounding just under a whole column", () => {
    expect(gridColumnsForWidth(widgetWidthRem(5) - 0.03)).toBe(5);
  });
});

describe("stripsThatFit", () => {
  it("counts strips of the given width with the row gap and padding", () => {
    // Row = 21.75 − 1 = 20.75rem; strips of 6rem + 0.75 gap: (20.75 + 0.75) / 6.75 = 3.18 → 3.
    expect(stripsThatFit(21.75, 6)).toBe(3);
  });

  it("is always at least one", () => {
    expect(stripsThatFit(2, 6)).toBe(1);
  });
});

describe("computePaginationLayout: one channel per grid column", () => {
  it.each([3, 4, 5, 6, 7, 11])("a %i-column widget gets %i slots when strips are narrow enough", (columns) => {
    expect(computePaginationLayout(widthPx(columns), 20, ROOT, FALLBACK_STRIP_NEED_REM).slots).toBe(columns);
  });

  it("does not paginate when all channels fit", () => {
    const layout = computePaginationLayout(widthPx(6), 4, ROOT);
    expect(layout.paginated).toBe(false);
    expect(layout.perPage).toBe(4);
    expect(layout.pageCount).toBe(1);
  });

  it("paginates when channels exceed the slots; the last slot is the pager", () => {
    // 6 columns, 9 channels → perPage 5, 2 pages.
    const layout = computePaginationLayout(widthPx(6), 9, ROOT);
    expect(layout.paginated).toBe(true);
    expect(layout.perPage).toBe(5);
    expect(layout.pageCount).toBe(2);
  });

  it("boundary: exactly 3 slots with overflow → 2 channels + the pager", () => {
    const layout = computePaginationLayout(widthPx(3), 9, ROOT);
    expect(layout.paginated).toBe(true);
    expect(layout.perPage).toBe(2);
  });

  it("handles zero channels", () => {
    const layout = computePaginationLayout(widthPx(3), 0, ROOT);
    expect(layout.paginated).toBe(false);
    expect(layout.pageCount).toBe(0);
  });

  it("always fits at least one strip even on a tiny width", () => {
    expect(computePaginationLayout(10, 5, ROOT).perPage).toBeGreaterThanOrEqual(1);
  });
});

describe("computePaginationLayout: a strip that needs more than a column takes more", () => {
  it("a wider measured strip gives fewer slots than columns, and the pages re-flow", () => {
    const narrow = computePaginationLayout(widthPx(5), 10, ROOT, 5.5);
    const wide = computePaginationLayout(widthPx(5), 10, ROOT, 8.5);
    expect(narrow.slots).toBe(5);
    expect(wide.slots).toBeLessThan(5);
    expect(wide.perPage).toBeLessThan(narrow.perPage);
    expect(wide.pageCount).toBeGreaterThan(narrow.pageCount);
  });

  it("converts with the current root size: the same pixels are more rem on a scaled-down dashboard", () => {
    // 5 columns at the scaled root (10.88px) and strips needing 5.9rem (pixel-sized parts grew in rem) still fit 5.
    const scaledRoot = 10.88;
    expect(computePaginationLayout(widgetWidthRem(5) * scaledRoot, 10, scaledRoot, 5.9).slots).toBe(5);
    // But strips needing 7.5rem do not: only 4 fit in the row.
    expect(computePaginationLayout(widgetWidthRem(5) * scaledRoot, 10, scaledRoot, 7.5).slots).toBe(4);
  });

  it("every slot always has at least the measured width (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 12 }), fc.double({ min: 4, max: 12, noNaN: true }), (columns, needRem) => {
        const { slots } = computePaginationLayout(widthPx(columns), 50, ROOT, needRem);
        const rowRem = widgetWidthRem(columns) - 1; // minus the row padding
        // With more than one slot, slots strips of needRem plus their gaps fit the row.
        if (slots > 1) expect(slots * needRem + (slots - 1) * 0.75).toBeLessThanOrEqual(rowRem + 1e-9);
        expect(slots).toBeLessThanOrEqual(columns);
      }),
    );
  });
});

describe("channelsForPage", () => {
  it("returns the correct 1-based channels for each page", () => {
    // perPage 2, 5 channels.
    expect(channelsForPage(0, 2, 5)).toEqual([1, 2]);
    expect(channelsForPage(1, 2, 5)).toEqual([3, 4]);
    expect(channelsForPage(2, 2, 5)).toEqual([5]); // last page partial
  });

  it("returns [] for a page past the end", () => {
    expect(channelsForPage(5, 2, 4)).toEqual([]);
  });
});

describe("rangeLabel", () => {
  it("formats an accurate range for a full page", () => {
    // perPage 3, 9 channels: page 1 (0-based) → channels 4–6.
    expect(rangeLabel(1, 3, 9)).toBe("See channels 4–6 of 9");
  });

  it("clamps the end to the channel count on the last page", () => {
    expect(rangeLabel(2, 3, 8)).toBe("See channels 7–8 of 8");
  });

  it("labels the first range", () => {
    expect(rangeLabel(0, 3, 9)).toBe("See channels 1–3 of 9");
  });
});

describe("computePaginationLayout at a scaled root font size (Req 2.10)", () => {
  it("fits the same number of strips when the widget is the same size in rem", () => {
    // A widget 30rem wide: 480px at a 16px root, 434.4px at a 14.48px root. Both span 4 columns.
    const full = computePaginationLayout(480, 16, 16);
    const scaled = computePaginationLayout(30 * 14.48, 16, 14.48);
    expect(scaled).toEqual(full);
    expect(full.perPage).toBe(3); // 4 slots, the last is the pager
  });

  it("would undercount if the scaled width were divided by a fixed 16", () => {
    expect(computePaginationLayout(30 * 14.48, 16, 16).perPage).toBeLessThan(computePaginationLayout(30 * 14.48, 16, 14.48).perPage);
  });
});
