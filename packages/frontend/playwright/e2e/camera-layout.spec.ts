import { test, expect, type Locator, type Page } from "@playwright/test";
import { openCameraWidget } from "../support/routes/camera";
import { cameraPresetPayload, cameraStatePayload } from "../fixtures/payloads/camera";
import {
  TEST_ID_CAMERA_CONTROLS,
  TEST_ID_CAMERA_FOCUS_SLIDER,
  TEST_ID_CAMERA_MODAL_BODY,
  TEST_ID_CAMERA_PAD,
  TEST_ID_CAMERA_PREVIEW,
  TEST_ID_CAMERA_PRESETS,
  TEST_ID_CAMERA_RESET_PTZ_BUTTON,
  TEST_ID_CAMERA_SECONDARY,
  TEST_ID_CAMERA_SELECTOR_AREA,
  TEST_ID_CAMERA_WIDGET,
  TEST_ID_CAMERA_ZOOM_SLIDER,
  TEST_ID_MODAL_CONTAINER,
  TEST_ID_PTZ_JOYSTICK,
} from "../../src/constants/testIds";

/**
 * Camera widget layout in a real browser (video-control-and-preview Req 4.4-4.8, 5.1, 8.1).
 *
 * Why Playwright and not jsdom: every claim here is about real sizes and positions (how big the video is, where the
 * selector sits, whether presets scroll, how tall the zoom slider is), which jsdom cannot compute.
 *
 * The arrangement under test:
 *  - wide (tablet): row 1 [ video | selector over Reset PTZ ], row 2 [ presets (2 columns, scroll) | joystick ], and the zoom
 *    slider to the right of both rows, the full height of the widget
 *  - stacked (phone): [ selector  Reset PTZ ] / [ video ; joystick + presets (1 column, scroll) ] with the zoom slider
 *    spanning the video and joystick rows but not the top row.
 *
 * Sizes are compared in rem (the dashboard scales its root font size to fit the screen), so a check holds on a scaled
 * tablet as well as on a full-size one.
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function rootRem(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
}

async function box(locator: Locator): Promise<Box> {
  const result = await locator.boundingBox();
  if (!result) throw new Error("element has no box (not rendered or hidden)");
  return result;
}

const right = (b: Box): number => b.x + b.width;
const bottom = (b: Box): number => b.y + b.height;

function overlaps(a: Box, b: Box): boolean {
  const tolerance = 1; // sub-pixel rounding between neighbouring boxes
  return a.x < right(b) - tolerance && b.x < right(a) - tolerance && a.y < bottom(b) - tolerance && b.y < bottom(a) - tolerance;
}

/** The parts the layout arranges; none of them may overlap another, in any layout. */
async function expectNoOverlap(scope: Locator): Promise<void> {
  const ids = [
    TEST_ID_CAMERA_SELECTOR_AREA,
    TEST_ID_CAMERA_RESET_PTZ_BUTTON,
    TEST_ID_CAMERA_PREVIEW,
    TEST_ID_CAMERA_PRESETS,
    TEST_ID_CAMERA_PAD,
    TEST_ID_CAMERA_SECONDARY,
    TEST_ID_CAMERA_ZOOM_SLIDER,
  ];
  const boxes: Array<[string, Box]> = [];
  for (const id of ids) {
    const element = scope.getByTestId(id).first();
    if (await element.count()) boxes.push([id, await box(element)]);
  }
  for (let first = 0; first < boxes.length; first++) {
    for (let second = first + 1; second < boxes.length; second++) {
      expect(overlaps(boxes[first]![1], boxes[second]![1]), `${boxes[first]![0]} overlaps ${boxes[second]![0]}`).toBe(false);
    }
  }
}

/**
 * The presets box is on screen and at a real touch size (Req 8.1); the old layout squeezed it to 0 px. Checks the
 * container as well as the buttons: a button inside a zero-height, clipped container still has a size of its own
 * while being invisible. The first `visibleCount` buttons must be fully inside the container.
 */
async function expectPresetsUsable(scope: Locator, rem: number, visibleCount = 3): Promise<Box[]> {
  const container = await box(scope.getByTestId(TEST_ID_CAMERA_PRESETS));
  expect(container.height).toBeGreaterThanOrEqual(2.75 * rem - 1);
  const buttons = scope.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button");
  const boxes: Box[] = [];
  for (let index = 0; index < visibleCount; index++) {
    const button = await box(buttons.nth(index));
    expect(button.height).toBeGreaterThanOrEqual(2.75 * rem - 1);
    expect(button.y).toBeGreaterThanOrEqual(container.y - 1);
    expect(bottom(button)).toBeLessThanOrEqual(bottom(container) + 1);
    boxes.push(button);
  }
  return boxes;
}

async function expectJoystick(scope: Locator, rem: number): Promise<Box> {
  const joystick = await box(scope.getByTestId(TEST_ID_PTZ_JOYSTICK));
  expect(Math.abs(joystick.width - joystick.height)).toBeLessThanOrEqual(1); // a circle, not an oval
  expect(joystick.width).toBeGreaterThanOrEqual(7.5 * rem - 1); // Req 5.2
  return joystick;
}

/** The presets list scrolls inside its own box when there are more than fit. */
async function presetsScroll(scope: Locator): Promise<boolean> {
  return scope.getByTestId(TEST_ID_CAMERA_PRESETS).evaluate((element) => element.scrollHeight > element.clientHeight + 1);
}

/** Everything fits without the layout itself scrolling (vertical only: the 2-3 px a slider's hover halo reports sideways is clipped, not a lost control). */
async function expectNothingScrolls(scope: Locator): Promise<void> {
  const scrolls = await scope.evaluate((element) => element.scrollHeight > element.clientHeight + 1);
  expect(scrolls).toBe(false);
}

const widget = (page: Page): Locator => page.getByTestId(TEST_ID_CAMERA_WIDGET);

const manyPresets = () => Array.from({ length: 10 }, (_, index) => cameraPresetPayload(`Preset ${index + 1}`, index));

test.describe("wide layout: tablet in landscape (the main use)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("6x4: row 1 is the video with the camera selector over Reset PTZ beside it", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);

    const root = await box(controls);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const selector = await box(page.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA));
    const reset = await box(page.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));

    // The video comes first and takes everything the width allows: all but the side column (12rem) and the zoom slider.
    expect(video.width).toBeGreaterThanOrEqual(root.width - 12 * rem - 2.75 * rem - 2.5 * rem);
    expect(Math.abs(video.width / video.height - 16 / 9)).toBeLessThan(0.02);

    // The selector is next to the video, to its right, at the top, at least 12rem wide.
    expect(selector.x).toBeGreaterThanOrEqual(right(video) - 1);
    expect(selector.x - right(video)).toBeLessThanOrEqual(2 * rem);
    expect(Math.abs(selector.y - video.y)).toBeLessThanOrEqual(2);
    expect(selector.width).toBeGreaterThanOrEqual(12 * rem - 1);

    // Reset PTZ is stacked directly under the selector.
    expect(reset.y).toBeGreaterThanOrEqual(bottom(selector) - 1);
    expect(reset.y - bottom(selector)).toBeLessThanOrEqual(1.5 * rem);
    expect(reset.y - bottom(selector)).toBeGreaterThanOrEqual(1.2 * rem);
    expect(Math.abs(reset.x - selector.x)).toBeLessThanOrEqual(1);
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("6x4: row 2 is the presets with the joystick to their right, square and as large as the height left allows", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer" });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const root = await box(controls);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const presets = await box(page.getByTestId(TEST_ID_CAMERA_PRESETS));
    const joystick = await expectJoystick(controls, rem);
    const zoom = await box(page.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));

    // Row 2 is under row 1; the presets are on the left and the joystick on the right, top-aligned.
    expect(presets.y).toBeGreaterThanOrEqual(bottom(video) - 1);
    expect(joystick.x).toBeGreaterThanOrEqual(right(presets) - 1);
    expect(Math.abs(joystick.y - presets.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(presets.height - joystick.height)).toBeLessThanOrEqual(2);

    // The joystick takes the height left under the video (as large as possible), down to the bottom of the widget.
    expect(Math.abs(bottom(joystick) - bottom(root))).toBeLessThanOrEqual(3);
    expect(joystick.height).toBeGreaterThanOrEqual(9 * rem - 1);

    // It sits at the right end of row 2, just left of the zoom slider, which is to the right of both rows.
    expect(zoom.x).toBeGreaterThanOrEqual(right(joystick) - 1);
    expect(zoom.x - right(joystick)).toBeLessThanOrEqual(2 * rem);
    // A little more room than the usual gap between the presets and the joystick (1.25rem), and between the selector and Reset PTZ.
    expect(joystick.x - right(presets)).toBeGreaterThanOrEqual(1.2 * rem);
    await expectNoOverlap(controls);
  });

  test("the presets are two columns wide, left of the joystick, with room for both columns of buttons", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer" });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const buttons = await expectPresetsUsable(controls, rem, 3);
    expect(new Set(buttons.map((button) => Math.round(button.x))).size).toBe(2); // Wide + Pulpit on the first row, Choir on the second
    const presets = await box(page.getByTestId(TEST_ID_CAMERA_PRESETS));
    const joystick = await box(controls.getByTestId(TEST_ID_PTZ_JOYSTICK));
    expect(right(presets)).toBeLessThanOrEqual(joystick.x + 1);
    // The presets get everything the joystick leaves: two columns of at least 5.5rem.
    expect(presets.width).toBeGreaterThanOrEqual(11.5 * rem);
  });

  test("many presets scroll in their own box, which is exactly as tall as the joystick", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer", cameras: [cameraStatePayload({ presets: manyPresets() })] });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const joystick = await expectJoystick(controls, rem);
    const presets = await box(controls.getByTestId(TEST_ID_CAMERA_PRESETS));
    expect(Math.abs(presets.height - joystick.height)).toBeLessThanOrEqual(2);
    expect(await presetsScroll(controls)).toBe(true);
    await expectPresetsUsable(controls, rem, 2);
    // The video is as large as with three presets: presets do not take height from it, and the layout itself does not scroll.
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(25 * rem);
    await expectNothingScrolls(controls);
    await expectNoOverlap(controls);
    // The last preset is reachable by scrolling the box.
    const last = controls.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button", { name: "Preset 10" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeVisible();
  });

  test("the zoom slider runs the full height of the widget, to the right of both rows", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer" });
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const root = await box(controls);
    const zoom = await box(page.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));
    const selector = await box(page.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA));
    const presets = await box(page.getByTestId(TEST_ID_CAMERA_PRESETS));
    expect(Math.abs(zoom.y - root.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(zoom.height - root.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(right(zoom) - right(root))).toBeLessThanOrEqual(2);
    // Alongside row 1 (the selector) and row 2 (the presets) alike.
    expect(zoom.y).toBeLessThanOrEqual(selector.y + 1);
    expect(bottom(zoom)).toBeGreaterThanOrEqual(bottom(presets) - 1);
  });

  test("an administrator's focus slider and toggles go in the side column under Reset PTZ, and the video stays large", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvPowerUser" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const reset = await box(page.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
    const focus = await box(controls.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER));
    expect(focus.y).toBeGreaterThanOrEqual(bottom(reset) - 1);
    expect(focus.x).toBeGreaterThanOrEqual(right(video) - 1);
    // Same video as a volunteer gets.
    expect(video.width).toBeGreaterThanOrEqual(25 * rem);
    // Row 2 is not pushed down by the extra controls: the presets still start under the video.
    const presets = await box(page.getByTestId(TEST_ID_CAMERA_PRESETS));
    expect(presets.y - bottom(video)).toBeLessThanOrEqual(1.5 * rem);
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("5x4 (narrower than 6 columns) is not wide: it stacks", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openCameraWidget(page, { colSpan: 5, rowSpan: 4, role: "AvVolunteer" });
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
  });

  test("6x4 and 6x5 are wide", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 5, role: "AvVolunteer" });
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");
  });

  test("11x7: the video stops at the stream's own width and the joystick at its maximum, and everything still fits", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openCameraWidget(page, { colSpan: 11, rowSpan: 7, role: "AvVolunteer" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const joystick = await expectJoystick(page.getByTestId(TEST_ID_CAMERA_CONTROLS), rem);
    expect(video.width).toBeLessThanOrEqual(60 * rem + 1); // 960 px: more would only be upscaling
    expect(video.width).toBeGreaterThanOrEqual(50 * rem);
    expect(joystick.width).toBeLessThanOrEqual(18 * rem + 1);
    expect(joystick.width).toBeGreaterThan(14 * rem); // as large as the height allows
    await expectNoOverlap(page.getByTestId(TEST_ID_CAMERA_CONTROLS));
  });

  test("a widget too small for the controls shows just the preview, and a tap opens them in the modal (wide there)", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 3 });
    await expect(widget(page)).toHaveAttribute("data-layout", "compact");
    await expect(page.getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveCount(0);

    await page.getByTestId(TEST_ID_CAMERA_PREVIEW).click();
    const modal = page.getByTestId(TEST_ID_MODAL_CONTAINER);
    await expect(modal.getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveAttribute("data-layout", "wide");
    await expectPresetsUsable(modal, await rootRem(page));
    await expectNoOverlap(modal.getByTestId(TEST_ID_CAMERA_CONTROLS));
  });
});

test.describe("stacked layout: phone in portrait", () => {
  test.use({ viewport: { width: 400, height: 900 } });

  test("a 3x4 widget (volunteer): selector and Reset PTZ share the top row, with a gap between them", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 4, role: "AvVolunteer" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);

    const selector = await box(page.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA));
    const reset = await box(page.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));

    // Same row: vertical centers within a rem of each other, side by side with a visible gap.
    expect(Math.abs(selector.y + selector.height / 2 - (reset.y + reset.height / 2))).toBeLessThanOrEqual(rem);
    expect(reset.x - right(selector)).toBeGreaterThanOrEqual(0.5 * rem);
    // Both above the video.
    expect(bottom(selector)).toBeLessThanOrEqual(video.y + 1);
    expect(bottom(reset)).toBeLessThanOrEqual(video.y + 1);

    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("4 columns wide: the presets are ONE column left of the joystick, and scroll", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1400 }); // a portrait tablet: the grid has 7 columns, so a widget can be 4 or 5 wide
    await openCameraWidget(page, { colSpan: 4, rowSpan: 5, role: "AvVolunteer", cameras: [cameraStatePayload({ presets: manyPresets() })] });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const joystick = await expectJoystick(controls, rem);
    const presets = await box(controls.getByTestId(TEST_ID_CAMERA_PRESETS));

    // Beside the joystick (to its left, so the joystick is next to the zoom slider), the same height, top-aligned, with the wider gap.
    expect(joystick.x).toBeGreaterThanOrEqual(right(presets) - 1);
    expect(joystick.x - right(presets)).toBeGreaterThanOrEqual(1.2 * rem);
    expect(Math.abs(presets.y - joystick.y)).toBeLessThanOrEqual(2);
    // The presets may take the full height: at least the joystick's, and down to the bottom of the widget.
    expect(presets.height).toBeGreaterThanOrEqual(joystick.height - 2);
    expect(Math.abs(bottom(presets) - bottom(await box(controls)))).toBeLessThanOrEqual(3);

    // One column: every visible button starts at the same x.
    const buttons = controls.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button");
    const xs = new Set<number>();
    for (let index = 0; index < 3; index++) xs.add(Math.round((await box(buttons.nth(index))).x));
    expect(xs.size).toBe(1);

    // Ten presets do not fit in the height of the box: it scrolls, and the last one is reachable.
    expect(await presetsScroll(controls)).toBe(true);
    const last = buttons.filter({ hasText: "Preset 10" });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeVisible();
    await expectNothingScrolls(controls);
  });

  test("3 columns wide: the joystick is above the presets, which are two columns across the width and scroll", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 5, role: "AvVolunteer", cameras: [cameraStatePayload({ presets: manyPresets() })] });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const video = await box(controls.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const joystick = await expectJoystick(controls, rem);
    const presets = await box(controls.getByTestId(TEST_ID_CAMERA_PRESETS));
    const zoom = await box(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));

    expect(joystick.y).toBeGreaterThanOrEqual(bottom(video) - 1); // under the video
    expect(presets.y).toBeGreaterThanOrEqual(bottom(joystick) - 1); // and the presets under the joystick
    expect(presets.width).toBeGreaterThanOrEqual(joystick.width + 2.75 * rem); // across the width, under the zoom slider too
    expect(bottom(zoom)).toBeLessThanOrEqual(bottom(joystick) + 2); // the zoom slider ends with the joystick row
    await expectPresetsUsable(controls, rem, 3);
    expect(await presetsScroll(controls)).toBe(true);
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("5 columns wide: the presets and the joystick each take half the width (less the gap) and the joystick is large", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1400 }); // a portrait tablet: the grid has 7 columns, so a widget can be 4 or 5 wide
    await openCameraWidget(page, { colSpan: 5, rowSpan: 5, role: "AvVolunteer", cameras: [cameraStatePayload({ presets: manyPresets() })] });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const joystick = await expectJoystick(controls, rem);
    const presets = await box(controls.getByTestId(TEST_ID_CAMERA_PRESETS));
    const video = await box(controls.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const zoom = await box(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));

    expect(joystick.width).toBeGreaterThanOrEqual(15 * rem); // about half of the 34rem beside the zoom slider, less the gap
    expect(Math.abs(joystick.width - (presets.width + 0.5 * rem))).toBeLessThanOrEqual(1.5 * rem); // the two halves match
    expect(video.width).toBeLessThan(zoom.x - 0.75 * rem - (await box(controls)).x); // the video is a little narrower than the full width
    expect(video.width).toBeGreaterThanOrEqual(0.7 * (zoom.x - 0.75 * rem - (await box(controls)).x) - 2);
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("the zoom slider spans the video and the joystick, but not the top row", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1400 }); // a portrait tablet: the grid has 7 columns, so a widget can be 4 or 5 wide
    await openCameraWidget(page, { colSpan: 4, rowSpan: 4, role: "AvVolunteer" });
    const rem = await rootRem(page);
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const zoom = await box(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));
    const video = await box(controls.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const joystick = await box(controls.getByTestId(TEST_ID_PTZ_JOYSTICK));
    const selector = await box(controls.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA));
    const reset = await box(controls.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));

    expect(Math.abs(zoom.y - video.y)).toBeLessThanOrEqual(2); // starts at the top of the video
    expect(Math.abs(bottom(zoom) - bottom(joystick))).toBeLessThanOrEqual(2); // ends at the bottom of the joystick
    expect(zoom.y).toBeGreaterThanOrEqual(Math.max(bottom(selector), bottom(reset)) - 1); // not up beside the selector / Reset PTZ
    expect(zoom.x).toBeGreaterThanOrEqual(right(video) - 1); // at the right of the video
    expect(zoom.x - right(joystick)).toBeLessThanOrEqual(1.5 * rem); // the joystick is right next to the zoom slider
  });

  test("a tall widget fits everything, including an administrator's extras, with no modal", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 5, role: "AvPowerUser" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(11 * rem - 1);
    await expectPresetsUsable(controls, rem, 2); // joystick above the presets at 3 columns: one row of two is guaranteed, the rest scroll
    await expectJoystick(controls, rem);
    await expect(controls.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toBeVisible();
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
    await expect(page.getByTestId(TEST_ID_MODAL_CONTAINER)).toHaveCount(0);
  });

  test("a short widget shows the preview, and the modal stacks every control", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 3 });
    await expect(widget(page)).toHaveAttribute("data-layout", "compact");

    await page.getByTestId(TEST_ID_CAMERA_PREVIEW).click();
    const modal = page.getByTestId(TEST_ID_MODAL_CONTAINER);
    const controls = modal.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls).toHaveAttribute("data-layout", "stacked");
    const rem = await rootRem(page);

    // Before this rework the picture was a thumbnail squeezed beside a fixed-width control column.
    const modalBody = await box(modal.getByTestId(TEST_ID_CAMERA_MODAL_BODY));
    const video = await box(controls.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(modalBody.width * 0.7);

    await expectPresetsUsable(controls, rem);
    await expectJoystick(controls, rem);
    await expectNoOverlap(controls);

    // Nothing hangs off the side of the modal.
    const modalBox = await box(modal);
    for (const id of [TEST_ID_CAMERA_PREVIEW, TEST_ID_CAMERA_PRESETS, TEST_ID_CAMERA_PAD, TEST_ID_CAMERA_ZOOM_SLIDER, TEST_ID_CAMERA_RESET_PTZ_BUTTON]) {
      const area = await box(controls.getByTestId(id));
      expect(area.x).toBeGreaterThanOrEqual(modalBox.x - 1);
      expect(right(area)).toBeLessThanOrEqual(right(modalBox) + 1);
    }
  });

  test("tapping a preset in the stacked widget sends the command, without opening anything", async ({ page }) => {
    const socket = await openCameraWidget(page, { colSpan: 3, rowSpan: 5, role: "AvVolunteer" });
    await page.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button", { name: "Pulpit" }).click();
    await expect
      .poll(() => socket.commands().filter(([event]) => event === "cts:camera:preset:activate"))
      .toEqual([["cts:camera:preset:activate", { cameraId: "cam1", presetId: "preset-1" }]]);
    await expect(page.getByTestId(TEST_ID_MODAL_CONTAINER)).toHaveCount(0);
  });
});

test.describe("stacked layout: portrait tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("a 4x6 widget stacks, with the video as wide as the widget allows beside the zoom slider", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 4, rowSpan: 6, role: "AvVolunteer" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const root = await box(controls);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(root.width - 2.75 * rem - 0.75 * rem - 2);
    await expectPresetsUsable(controls, rem);
    await expectNoOverlap(controls);
  });
});

test.describe("what each role sees", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("a volunteer sees presets, joystick, zoom and Reset PTZ but no focus or AI controls", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, role: "AvVolunteer" });
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls.getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_PRESETS)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toHaveCount(0);
  });

  test("a camera with no pan, tilt or zoom shows no joystick or zoom, and the presets still get their space", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, cameras: [cameraStatePayload({ features: [], capabilities: { tapToCenter: false } })] });
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls.getByTestId(TEST_ID_PTZ_JOYSTICK)).toHaveCount(0);
    await expect(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toHaveCount(0);
    await expect(controls.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toHaveCount(0);
    await expectPresetsUsable(controls, await rootRem(page));
  });
});
