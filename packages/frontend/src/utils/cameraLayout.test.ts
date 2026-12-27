import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  computeCameraLayout,
  extrasBlockRem,
  JOYSTICK_MAX_REM,
  JOYSTICK_REM,
  SELECTOR_HEIGHT_REM,
  PRESET_BUTTON_REM,
  JOYSTICK_MIN_REM,
  MODAL_JOYSTICK_REM,
  SIDE_COLUMN_MIN_REM,
  WIDE_PRESET_COLUMN_MIN_REM,
  PRESET_GAP_REM,
  MAX_VIDEO_WIDTH_REM,
  MIN_VIDEO_WIDTH_REM,
  MODAL_WIDE_MIN_WIDTH_REM,
  ROW_GAP_REM,
  WIDE_MIN_ASPECT,
  WIDE_MIN_WIDTH_REM,
  WIDE_PAD_GAP_REM,
  ZOOM_COLUMN_REM,
} from "./cameraLayout";
import type { CameraLayoutInput } from "./cameraLayout";

/** What a volunteer sees: selector, Reset PTZ, joystick, zoom, presets. An administrator also sees the focus slider and toggles. */
const ADMIN_EXTRAS = extrasBlockRem({ focus: true, toggleCount: 3 });

const base: CameraLayoutInput = { widthRem: 40, heightRem: 25, presetCount: 3, hasJoystick: true, hasZoom: true, hasReset: true, extrasRem: 0 };
const layout = (overrides: Partial<CameraLayoutInput>) => computeCameraLayout({ ...base, ...overrides });

describe("computeCameraLayout: which layout", () => {
  // Content-area sizes (rem) of real widgets on a 16px root: a widget's content is its cell size minus the title bar and padding.
  it.each`
    scenario                                                          | widthRem | heightRem | extrasRem       | expected
    ${"3x2 widget (the minimum)"}                                     | ${21.75} | ${11}     | ${0}            | ${"compact"}
    ${"3x3 widget (372x372)"}                                         | ${21.75} | ${19.25}  | ${0}            | ${"compact"}
    ${"3x4 widget, volunteer"}                                        | ${21.75} | ${27.25}  | ${0}            | ${"stacked"}
    ${"3x4 widget, admin"}                                            | ${21.75} | ${27.25}  | ${ADMIN_EXTRAS} | ${"compact"}
    ${"3x5 widget, admin"}                                            | ${21.75} | ${35.25}  | ${ADMIN_EXTRAS} | ${"stacked"}
    ${"4x3 widget (500x372)"}                                         | ${29.75} | ${19.25}  | ${0}            | ${"compact"}
    ${"5x4 widget (narrower than 6 columns)"}                         | ${38}    | ${27.25}  | ${0}            | ${"stacked"}
    ${"6x4 widget (756x500), volunteer"}                              | ${45.75} | ${27.25}  | ${0}            | ${"wide"}
    ${"6x5 widget"}                                                   | ${45.75} | ${35.25}  | ${0}            | ${"wide"}
    ${"6x4 widget, admin (extras are in the side column)"}            | ${45.75} | ${27.25}  | ${ADMIN_EXTRAS} | ${"wide"}
    ${"11x7 widget (1396x884)"}                                       | ${85.5}  | ${52.25}  | ${0}            | ${"wide"}
    ${"square 24x24 area: too short for video, joystick and presets"} | ${24.25} | ${24.25}  | ${0}            | ${"compact"}
    ${"portrait tablet 4x6"}                                          | ${24.25} | ${35.25}  | ${0}            | ${"stacked"}
    ${"near-square area, tall enough"}                                | ${32}    | ${30}     | ${0}            | ${"stacked"}
  `("$scenario is $expected", ({ widthRem, heightRem, extrasRem, expected }) => {
    expect(layout({ widthRem, heightRem, extrasRem }).mode).toBe(expected);
  });

  it("goes wide exactly at the aspect ratio threshold", () => {
    const height = 40; // tall enough that the stacked layout fits just below the aspect threshold, and wide enough for 6 columns
    expect(layout({ widthRem: height * WIDE_MIN_ASPECT, heightRem: height }).mode).toBe("wide");
    expect(layout({ widthRem: height * WIDE_MIN_ASPECT - 0.1, heightRem: height }).mode).toBe("stacked");
  });

  it("goes wide from 6 grid columns wide (45.75rem of content), not from 5 (38rem), however tall", () => {
    expect(layout({ widthRem: WIDE_MIN_WIDTH_REM, heightRem: 27 }).mode).toBe("wide");
    expect(layout({ widthRem: WIDE_MIN_WIDTH_REM - 0.1, heightRem: 27 }).mode).toBe("stacked");
    expect(layout({ widthRem: 38, heightRem: 27.25 }).mode).toBe("stacked");
    expect(layout({ widthRem: 45.75, heightRem: 27.25 }).mode).toBe("wide");
  });

  it("needs the height for a usable video above a usable joystick row", () => {
    const minimumHeight = (MIN_VIDEO_WIDTH_REM * 9) / 16 + ROW_GAP_REM + JOYSTICK_MIN_REM;
    expect(layout({ widthRem: 46, heightRem: minimumHeight + 0.05 }).mode).toBe("wide");
    expect(layout({ widthRem: 46, heightRem: minimumHeight - 0.5 }).mode).not.toBe("wide");
  });

  it("without a zoom slider the video gets that column's width back", () => {
    // Tall enough that the width, not the height, limits the video.
    const withZoom = layout({ widthRem: 45.75, heightRem: 33 }).videoMaxWidthRem!;
    const withoutZoom = layout({ widthRem: 45.75, heightRem: 33, hasZoom: false }).videoMaxWidthRem!;
    expect(withoutZoom - withZoom).toBeCloseTo(ZOOM_COLUMN_REM + ROW_GAP_REM, 5);
  });

  it("falls back to compact rather than squeezing the controls below their minimum", () => {
    expect(layout({ widthRem: 21.75, heightRem: 15 }).mode).toBe("compact");
    expect(layout({ widthRem: 12, heightRem: 40 }).mode).toBe("compact");
  });

  it("needs a taller widget for an administrator's focus slider and toggles than for a volunteer", () => {
    expect(layout({ widthRem: 21.75, heightRem: 30, extrasRem: 0 }).mode).toBe("stacked");
    expect(layout({ widthRem: 21.75, heightRem: 30, extrasRem: ADMIN_EXTRAS }).mode).toBe("compact");
  });

  it("needs less when there are no presets or no joystick", () => {
    // 3x3 (21.75 x 19.25) is too short for the joystick row, but fits when there is no joystick and no presets.
    expect(layout({ widthRem: 21.75, heightRem: 19.25 }).mode).toBe("compact");
    expect(layout({ widthRem: 21.75, heightRem: 19.25, hasJoystick: false, presetCount: 0 }).mode).toBe("stacked");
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

  it("takes everything the side column and zoom slider leave, in wide mode (video first)", () => {
    const result = layout({ widthRem: 45.75, heightRem: 27.25 });
    expect(result.mode).toBe("wide");
    expect(result.videoMaxWidthRem).toBeCloseTo(45.75 - (ZOOM_COLUMN_REM + ROW_GAP_REM) - SIDE_COLUMN_MIN_REM - ROW_GAP_REM, 5);
  });

  it("is limited by the height in wide mode when the area is short and wide, so the joystick row keeps its minimum", () => {
    const result = layout({ widthRem: 80, heightRem: 22 });
    expect(result.mode).toBe("wide");
    expect(result.videoMaxWidthRem!).toBeLessThan(80 - SIDE_COLUMN_MIN_REM);
    // Video height + gap + the joystick that is left fits exactly in the height.
    expect((result.videoMaxWidthRem! * 9) / 16 + ROW_GAP_REM + result.joystickRem!).toBeCloseTo(22, 5);
  });

  it("an administrator's focus and toggles do not shrink the wide video: they live in the side column", () => {
    const volunteer = layout({ widthRem: 80, heightRem: 24, extrasRem: 0 }).videoMaxWidthRem!;
    const admin = layout({ widthRem: 80, heightRem: 24, extrasRem: ADMIN_EXTRAS }).videoMaxWidthRem!;
    expect(admin).toBe(volunteer);
  });

  it("never exceeds the maximum, however large the area", () => {
    expect(layout({ widthRem: 200, heightRem: 120 }).videoMaxWidthRem).toBe(MAX_VIDEO_WIDTH_REM);
    expect(layout({ widthRem: 200, heightRem: null }).videoMaxWidthRem).toBe(MAX_VIDEO_WIDTH_REM);
  });

  it("in a stacked modal is the width minus the zoom slider", () => {
    expect(layout({ widthRem: 23, heightRem: null }).videoMaxWidthRem).toBeCloseTo(23 - ZOOM_COLUMN_REM - ROW_GAP_REM, 5);
  });

  it("is never below the minimum, nor above the maximum, for any layout that shows the video with controls (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 120, noNaN: true }),
        fc.option(fc.double({ min: 5, max: 80, noNaN: true }), { nil: null }),
        fc.integer({ min: 0, max: 8 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.double({ min: 0, max: 12, noNaN: true }),
        (widthRem, heightRem, presetCount, hasJoystick, hasZoom, hasReset, extrasRem) => {
          const result = computeCameraLayout({ widthRem, heightRem, presetCount, hasJoystick, hasZoom, hasReset, extrasRem });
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

describe("computeCameraLayout: joystick size", () => {
  it("is the height left under the video, as large as that allows (video first)", () => {
    const result = layout({ widthRem: 45.75, heightRem: 27.25 });
    const expected = 27.25 - (result.videoMaxWidthRem! * 9) / 16 - ROW_GAP_REM;
    expect(result.joystickRem).toBeCloseTo(expected, 5);
    expect(result.joystickRem!).toBeGreaterThanOrEqual(JOYSTICK_MIN_REM);
  });

  it("is capped, however much height is left", () => {
    expect(layout({ widthRem: 200, heightRem: 120 }).joystickRem).toBe(JOYSTICK_MAX_REM);
  });

  it("is a fixed size in the wide modal, whose height is not known", () => {
    expect(layout({ widthRem: 60, heightRem: null }).joystickRem).toBe(MODAL_JOYSTICK_REM);
  });

  it("leaves two columns of presets room beside it", () => {
    const result = layout({ widthRem: 46, heightRem: 30 });
    expect(result.mode).toBe("wide");
    const main = 46 - (ZOOM_COLUMN_REM + ROW_GAP_REM);
    expect(result.joystickRem! + WIDE_PAD_GAP_REM + 2 * WIDE_PRESET_COLUMN_MIN_REM + PRESET_GAP_REM).toBeLessThanOrEqual(main + 1e-9);
  });

  it("is null when there is no joystick, and outside the wide layout", () => {
    expect(layout({ widthRem: 45.75, heightRem: 27.25, hasJoystick: false }).joystickRem).toBeNull();
    expect(layout({ widthRem: 21.75, heightRem: 15 }).joystickRem).toBeNull(); // compact
  });

  it("is the standard size in the stacked layout when the joystick is above the presets (3 columns)", () => {
    expect(layout({ widthRem: 21.75, heightRem: 27.25 }).joystickRem).toBe(JOYSTICK_REM);
  });

  it("is always within its limits when the layout is wide (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 120, noNaN: true }),
        fc.option(fc.double({ min: 5, max: 80, noNaN: true }), { nil: null }),
        fc.integer({ min: 0, max: 8 }),
        fc.boolean(),
        (widthRem, heightRem, presetCount, hasZoom) => {
          const result = computeCameraLayout({ widthRem, heightRem, presetCount, hasJoystick: true, hasZoom, hasReset: true, extrasRem: 0 });
          if (result.mode === "wide") {
            expect(result.joystickRem!).toBeGreaterThanOrEqual(JOYSTICK_MIN_REM - 1e-9);
            expect(result.joystickRem!).toBeLessThanOrEqual(JOYSTICK_MAX_REM + 1e-9);
          }
        },
      ),
    );
  });
});

describe("extrasBlockRem", () => {
  it("is zero when there is nothing to show", () => {
    expect(extrasBlockRem({ focus: false, toggleCount: 0 })).toBe(0);
  });

  it("grows with what is shown: focus < focus + toggles", () => {
    const focus = extrasBlockRem({ focus: true, toggleCount: 0 });
    const both = extrasBlockRem({ focus: true, toggleCount: 4 });
    expect(focus).toBeGreaterThan(0);
    expect(both).toBeGreaterThan(focus);
  });

  it("puts two toggles on a row", () => {
    const one = extrasBlockRem({ focus: false, toggleCount: 1 });
    const two = extrasBlockRem({ focus: false, toggleCount: 2 });
    const three = extrasBlockRem({ focus: false, toggleCount: 3 });
    expect(two).toBe(one);
    expect(three).toBeGreaterThan(two);
  });
});

describe("computeCameraLayout: the stacked pad (presets and joystick)", () => {
  const stackedBase = { heightRem: 35.25, presetCount: 6 };

  it("puts the joystick above the presets at 3 columns wide, where side by side is too cramped", () => {
    const result = layout({ ...stackedBase, widthRem: 21.75 });
    expect(result.mode).toBe("stacked");
    expect(result.stackedPad).toBe("over");
    expect(result.joystickRem).toBe(JOYSTICK_REM);
  });

  it("3 columns wide needs height for a video, the joystick and one row of presets, else it is compact", () => {
    const minimumHeight = SELECTOR_HEIGHT_REM + ROW_GAP_REM + (MIN_VIDEO_WIDTH_REM * 9) / 16 + ROW_GAP_REM + JOYSTICK_REM + ROW_GAP_REM + PRESET_BUTTON_REM;
    expect(layout({ widthRem: 21.75, heightRem: minimumHeight + 0.05, presetCount: 6 }).mode).toBe("stacked");
    expect(layout({ widthRem: 21.75, heightRem: minimumHeight - 0.05, presetCount: 6 }).mode).toBe("compact");
  });

  it("puts the presets beside the joystick from 4 columns wide, with the joystick half the width less the gap", () => {
    const four = layout({ ...stackedBase, widthRem: 29.75 });
    expect(four.stackedPad).toBe("beside");
    expect(four.joystickRem).toBeCloseTo((29.75 - (ZOOM_COLUMN_REM + ROW_GAP_REM) - WIDE_PAD_GAP_REM) / 2, 5);
  });

  it("5 columns wide follows the same rule: a larger joystick and a somewhat smaller video than the width would allow", () => {
    const five = layout({ ...stackedBase, widthRem: 38 });
    const mainRem = 38 - (ZOOM_COLUMN_REM + ROW_GAP_REM);
    expect(five.stackedPad).toBe("beside");
    expect(five.joystickRem).toBeCloseTo((mainRem - WIDE_PAD_GAP_REM) / 2, 5);
    expect(five.videoMaxWidthRem!).toBeLessThan(mainRem);
    expect(five.videoMaxWidthRem!).toBeGreaterThanOrEqual(0.7 * mainRem - 1e-9);
  });

  it("keeps the standard joystick when the height does not allow a bigger one without shrinking the video too much", () => {
    const short = layout({ widthRem: 38, heightRem: 27.25, presetCount: 6 });
    expect(short.stackedPad).toBe("beside");
    expect(short.joystickRem).toBe(JOYSTICK_REM);
  });

  it("the joystick is never larger than its maximum", () => {
    expect(layout({ widthRem: 45, heightRem: 80, presetCount: 6 }).joystickRem ?? 0).toBeLessThanOrEqual(JOYSTICK_MAX_REM);
  });
});
