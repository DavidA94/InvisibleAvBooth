import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  computeCameraLayout,
  presetsBlockRem,
  secondaryBlockRem,
  MAX_VIDEO_WIDTH_REM,
  MIN_VIDEO_WIDTH_REM,
  MODAL_WIDE_MIN_WIDTH_REM,
  SIDE_COLUMN_REM,
  WIDE_MIN_ASPECT,
} from "./cameraLayout";
import type { CameraLayoutInput } from "./cameraLayout";

/** What a volunteer sees: Reset PTZ only. An admin also sees focus and toggles, which is taller. */
const VOLUNTEER_SECONDARY = secondaryBlockRem({ reset: true, focus: false, toggleCount: 0 });
const ADMIN_SECONDARY = secondaryBlockRem({ reset: true, focus: true, toggleCount: 3 });

const base: CameraLayoutInput = { widthRem: 40, heightRem: 25, presetCount: 3, hasPad: true, secondaryRem: VOLUNTEER_SECONDARY };
const layout = (overrides: Partial<CameraLayoutInput>) => computeCameraLayout({ ...base, ...overrides });

describe("computeCameraLayout: which layout", () => {
  // Content-area sizes (rem) of real widgets on a 16px root: a widget's content is its cell size minus the title bar and padding.
  it.each`
    scenario                              | widthRem | heightRem | expected
    ${"3x3 widget (372x372)"}             | ${21.75} | ${19.25}  | ${"compact"}
    ${"3x2 widget (the minimum)"}         | ${21.75} | ${11}     | ${"compact"}
    ${"3x5 widget on a phone-width grid"} | ${21.75} | ${35.25}  | ${"stacked"}
    ${"4x3 widget (500x372)"}             | ${29.75} | ${19.25}  | ${"wide"}
    ${"6x4 widget (756x500)"}             | ${45.75} | ${27.25}  | ${"wide"}
    ${"11x7 widget (1396x884)"}           | ${85.5}  | ${52.25}  | ${"wide"}
    ${"portrait tablet 4x4 (402x402)"}    | ${24.25} | ${24.25}  | ${"compact"}
    ${"portrait tablet 4x6 (402x628)"}    | ${24.25} | ${35.25}  | ${"stacked"}
    ${"near-square area, tall enough"}    | ${32}    | ${30}     | ${"stacked"}
  `("$scenario is $expected", ({ widthRem, heightRem, expected }) => {
    expect(layout({ widthRem, heightRem }).mode).toBe(expected);
  });

  it("goes wide exactly at the aspect ratio threshold", () => {
    const height = 30; // tall enough that the stacked layout fits just below the aspect threshold
    expect(layout({ widthRem: height * WIDE_MIN_ASPECT, heightRem: height }).mode).toBe("wide");
    expect(layout({ widthRem: height * WIDE_MIN_ASPECT - 0.1, heightRem: height }).mode).toBe("stacked");
  });

  it("needs room for the side column plus a usable video to go wide", () => {
    expect(layout({ widthRem: SIDE_COLUMN_REM + MIN_VIDEO_WIDTH_REM, heightRem: 17 }).mode).toBe("wide");
    expect(layout({ widthRem: SIDE_COLUMN_REM + MIN_VIDEO_WIDTH_REM - 0.1, heightRem: 17 }).mode).not.toBe("wide");
  });

  it("falls back to compact rather than squeezing the controls below their minimum", () => {
    expect(layout({ widthRem: 21.75, heightRem: 15 }).mode).toBe("compact");
    expect(layout({ widthRem: 12, heightRem: 40 }).mode).toBe("compact");
  });

  it("needs more height when there is more to show", () => {
    // 3x4 (21.75 x 27.25) is too short for presets plus Reset PTZ, so it falls back to the preview-only view...
    expect(layout({ widthRem: 21.75, heightRem: 27.25, secondaryRem: VOLUNTEER_SECONDARY }).mode).toBe("compact");
    // ...but fits once there is nothing under the video to show.
    expect(layout({ widthRem: 21.75, heightRem: 27.25, presetCount: 0, secondaryRem: 0 }).mode).toBe("stacked");
    // An admin's focus and toggles need still more height than a volunteer's Reset PTZ.
    const volunteerNeeds = layout({ widthRem: 21.75, heightRem: 32, secondaryRem: VOLUNTEER_SECONDARY }).mode;
    const adminNeeds = layout({ widthRem: 21.75, heightRem: 32, secondaryRem: ADMIN_SECONDARY }).mode;
    expect(volunteerNeeds).toBe("stacked");
    expect(adminNeeds).toBe("compact");
  });

  describe("when the height is unknown (the modal)", () => {
    it.each`
      scenario                   | widthRem                          | expected
      ${"phone in portrait"}     | ${23}                             | ${"stacked"}
      ${"phone in landscape"}    | ${47}                             | ${"wide"}
      ${"tablet in portrait"}    | ${38}                             | ${"stacked"}
      ${"tablet in landscape"}   | ${60}                             | ${"wide"}
      ${"just below the cutoff"} | ${MODAL_WIDE_MIN_WIDTH_REM - 0.1} | ${"stacked"}
    `("$scenario is $expected", ({ widthRem, expected }) => {
      expect(layout({ widthRem, heightRem: null }).mode).toBe(expected);
    });

    it("is compact only when too narrow even for stacked", () => {
      expect(layout({ widthRem: 12, heightRem: null }).mode).toBe("compact");
    });
  });
});

describe("computeCameraLayout: video width", () => {
  it("is null in compact mode", () => {
    expect(layout({ widthRem: 21.75, heightRem: 19.25 }).videoMaxWidthRem).toBeNull();
  });

  it("fills the video column in wide mode when the height allows", () => {
    const result = layout({ widthRem: 45.75, heightRem: 27.25 });
    expect(result.videoMaxWidthRem).toBeCloseTo(45.75 - SIDE_COLUMN_REM, 5);
  });

  it("is limited by the height in wide mode, so the rows under the video still fit", () => {
    // Short and wide: the height, not the column, limits the video.
    const result = layout({ widthRem: 80, heightRem: 18 });
    expect(result.mode).toBe("wide");
    expect(result.videoMaxWidthRem!).toBeLessThan(80 - SIDE_COLUMN_REM);
  });

  it("never exceeds the maximum, however large the area", () => {
    expect(layout({ widthRem: 200, heightRem: 120 }).videoMaxWidthRem).toBe(MAX_VIDEO_WIDTH_REM);
    expect(layout({ widthRem: 200, heightRem: null }).videoMaxWidthRem).toBe(MAX_VIDEO_WIDTH_REM);
  });

  it("is the full width in a stacked modal", () => {
    expect(layout({ widthRem: 23, heightRem: null }).videoMaxWidthRem).toBe(23);
  });

  it("is never below the minimum for any layout that shows the video with controls (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 120, noNaN: true }),
        fc.option(fc.double({ min: 5, max: 80, noNaN: true }), { nil: null }),
        fc.integer({ min: 0, max: 8 }),
        fc.boolean(),
        fc.double({ min: 0, max: 12, noNaN: true }),
        (widthRem, heightRem, presetCount, hasPad, secondaryRem) => {
          const result = computeCameraLayout({ widthRem, heightRem, presetCount, hasPad, secondaryRem });
          if (result.mode === "compact") {
            expect(result.videoMaxWidthRem).toBeNull();
          } else {
            expect(result.videoMaxWidthRem!).toBeGreaterThanOrEqual(MIN_VIDEO_WIDTH_REM);
            expect(result.videoMaxWidthRem!).toBeLessThanOrEqual(MAX_VIDEO_WIDTH_REM);
          }
        },
      ),
    );
  });
});

describe("presetsBlockRem", () => {
  it("is zero with no presets", () => {
    expect(presetsBlockRem(30, 0)).toBe(0);
  });

  it("is one row when they fit across and two when they do not, never more than two", () => {
    const oneRow = presetsBlockRem(40, 3);
    const twoRows = presetsBlockRem(15, 4);
    const manyPresets = presetsBlockRem(15, 40);
    expect(twoRows).toBeGreaterThan(oneRow);
    expect(manyPresets).toBe(twoRows); // capped at two rows; the rest scroll
  });
});

describe("secondaryBlockRem", () => {
  it("is zero when there is nothing to show", () => {
    expect(secondaryBlockRem({ reset: false, focus: false, toggleCount: 0 })).toBe(0);
  });

  it("grows with what is shown: Reset PTZ < Reset + focus < plus toggles", () => {
    const reset = secondaryBlockRem({ reset: true, focus: false, toggleCount: 0 });
    const focus = secondaryBlockRem({ reset: true, focus: true, toggleCount: 0 });
    const toggles = secondaryBlockRem({ reset: true, focus: true, toggleCount: 4 });
    expect(reset).toBeGreaterThan(0);
    expect(focus).toBeGreaterThan(reset);
    expect(toggles).toBeGreaterThan(focus);
  });

  it("puts two toggles on a row", () => {
    const one = secondaryBlockRem({ reset: false, focus: false, toggleCount: 1 });
    const two = secondaryBlockRem({ reset: false, focus: false, toggleCount: 2 });
    const three = secondaryBlockRem({ reset: false, focus: false, toggleCount: 3 });
    expect(two).toBe(one);
    expect(three).toBeGreaterThan(two);
  });
});
