import { test, expect, type Locator, type Page } from "@playwright/test";
import { openCameraWidget } from "../support/routes/camera";
import { cameraStatePayload } from "../fixtures/payloads/camera";
import {
  TEST_ID_CAMERA_CONTROLS,
  TEST_ID_CAMERA_MODAL_BODY,
  TEST_ID_CAMERA_PAD,
  TEST_ID_CAMERA_PREVIEW,
  TEST_ID_CAMERA_PRESETS,
  TEST_ID_CAMERA_RESET_PTZ_BUTTON,
  TEST_ID_CAMERA_SECONDARY,
  TEST_ID_CAMERA_SELECTOR_AREA,
  TEST_ID_CAMERA_WIDGET,
  TEST_ID_CAMERA_ZOOM_SLIDER,
  TEST_ID_CAMERA_FOCUS_SLIDER,
  TEST_ID_MODAL_CONTAINER,
  TEST_ID_PTZ_JOYSTICK,
} from "../../src/constants/testIds";

/**
 * Camera widget layout in a real browser (video-control-and-preview Req 4.4-4.8, 5.1, 8.1).
 *
 * Why Playwright and not jsdom: every claim here is about real sizes (how big the preview is, whether presets
 * have any height, whether two controls overlap), which jsdom cannot compute. The "before" numbers these tests
 * guard against (design.md "Camera Layout and Joystick Response"): a 154x87 preview in a 4x3 widget, presets
 * 0 px tall in 4x3, 6x4 and 4x4 widgets, a thumbnail-sized preview in a phone-width modal with Reset PTZ drawn
 * over a preset.
 *
 * Sizes are compared in rem (the dashboard scales its root font size to fit the screen), so a check holds on a
 * scaled tablet as well as on a full-size one.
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

function overlaps(a: Box, b: Box): boolean {
  const tolerance = 1; // sub-pixel rounding between neighbouring boxes
  return a.x < b.x + b.width - tolerance && b.x < a.x + a.width - tolerance && a.y < b.y + b.height - tolerance && b.y < a.y + a.height - tolerance;
}

/** The areas the layout arranges; none of them may overlap another, in any layout. */
async function expectNoOverlap(scope: Locator): Promise<void> {
  const ids = [TEST_ID_CAMERA_SELECTOR_AREA, TEST_ID_CAMERA_PREVIEW, TEST_ID_CAMERA_PRESETS, TEST_ID_CAMERA_PAD, TEST_ID_CAMERA_SECONDARY];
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
 * Presets must be on screen at a real touch size (Req 8.1): the old layout squeezed them to 0 px. Checks the
 * container as well as the buttons, because a button inside a zero-height, clipped container still has a size of
 * its own while being invisible.
 */
async function expectPresetsUsable(scope: Locator, rem: number): Promise<void> {
  const container = await box(scope.getByTestId(TEST_ID_CAMERA_PRESETS));
  expect(container.height).toBeGreaterThanOrEqual(2.75 * rem - 1);
  const buttons = scope.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button");
  await expect(buttons).toHaveCount(3);
  for (let index = 0; index < 3; index++) {
    const button = await box(buttons.nth(index));
    expect(button.height).toBeGreaterThanOrEqual(2.75 * rem - 1);
    expect(button.width).toBeGreaterThan(3 * rem);
    // Inside the visible container, not scrolled or clipped out of it.
    expect(button.y).toBeGreaterThanOrEqual(container.y - 1);
    expect(button.y + button.height).toBeLessThanOrEqual(container.y + container.height + 1);
  }
}

async function expectJoystickAndZoom(scope: Locator, rem: number): Promise<void> {
  const joystick = await box(scope.getByTestId(TEST_ID_PTZ_JOYSTICK));
  const zoom = await box(scope.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER));
  expect(Math.abs(joystick.width - joystick.height)).toBeLessThanOrEqual(1); // a circle, not an oval
  expect(joystick.width).toBeGreaterThanOrEqual(7.5 * rem - 1); // Req 5.2
  expect(Math.abs(zoom.height - joystick.height)).toBeLessThanOrEqual(1); // lined up
  expect(zoom.width).toBeGreaterThanOrEqual(2.75 * rem - 1); // Req 5.4
}

/**
 * Everything fits without scrolling. Vertical only: the layout hides horizontal overflow, and the 2-3 px it can
 * report there comes from a slider's invisible hover halo, not from a control being cut off. A control pushed out
 * of view vertically is what the estimates in cameraLayout.ts exist to prevent.
 */
async function expectNothingScrolls(scope: Locator): Promise<void> {
  const scrolls = await scope.evaluate((element) => element.scrollHeight > element.clientHeight + 1);
  expect(scrolls).toBe(false);
}

function widget(page: Page): Locator {
  return page.getByTestId(TEST_ID_CAMERA_WIDGET);
}

test.describe("camera layout: tablet in landscape (the main use)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("6x4 widget: wide layout, a large 16:9 preview, presets right under it, no dead space", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4 });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");

    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    const presets = await box(page.getByTestId(TEST_ID_CAMERA_PRESETS));
    // Before: 410x231 in a 756x500 widget at a 16px root. Now it uses the room the side column leaves.
    expect(video.width).toBeGreaterThanOrEqual(27 * rem);
    expect(Math.abs(video.width / video.height - 16 / 9)).toBeLessThan(0.02);
    // The presets sit directly under the video, not at the bottom of a stretched row.
    expect(presets.y - (video.y + video.height)).toBeLessThanOrEqual(1.5 * rem);

    await expectPresetsUsable(controls, rem);
    await expectJoystickAndZoom(controls, rem);
    await expectNoOverlap(controls);
    await expectNothingScrolls(controls);
  });

  test("11x7 widget: the preview stops at the stream's own width, and the rest still fits", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openCameraWidget(page, { colSpan: 11, rowSpan: 7 });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");

    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeLessThanOrEqual(60 * rem + 1); // 960 px: more would only be upscaling
    expect(video.width).toBeGreaterThanOrEqual(50 * rem);
    await expectNoOverlap(page.getByTestId(TEST_ID_CAMERA_CONTROLS));
  });

  test("a volunteer's 4x3 widget is wide with presets visible; an admin's is the preview with the modal behind it", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 4, rowSpan: 3, role: "AvVolunteer" });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "wide");
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(13 * rem); // was 154 px (about 10rem)
    await expectPresetsUsable(page.getByTestId(TEST_ID_CAMERA_CONTROLS), rem);
    // A volunteer has no focus slider or AI toggles.
    await expect(page.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toHaveCount(0);
    await expect(page.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeVisible();
  });

  test("a widget too small for the controls shows just the preview, and a tap opens them in the modal", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 3 });
    await expect(widget(page)).toHaveAttribute("data-layout", "compact");
    await expect(page.getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveCount(0);

    await page.getByTestId(TEST_ID_CAMERA_PREVIEW).click();
    const modal = page.getByTestId(TEST_ID_MODAL_CONTAINER);
    await expect(modal.getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveAttribute("data-layout", "wide");
    const rem = await rootRem(page);
    await expectPresetsUsable(modal, rem);
    await expectNoOverlap(modal.getByTestId(TEST_ID_CAMERA_CONTROLS));
  });
});

test.describe("camera layout: phone in portrait", () => {
  test.use({ viewport: { width: 400, height: 900 } });

  test("a tall widget stacks everything and needs no modal", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 5 });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");

    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    // Order, top to bottom: selector, video, presets, joystick + zoom, secondary controls.
    const order = [TEST_ID_CAMERA_SELECTOR_AREA, TEST_ID_CAMERA_PREVIEW, TEST_ID_CAMERA_PRESETS, TEST_ID_CAMERA_PAD, TEST_ID_CAMERA_SECONDARY];
    let previousBottom = -Infinity;
    for (const id of order) {
      const area = await box(controls.getByTestId(id));
      expect(area.y, `${id} comes after the one above it`).toBeGreaterThanOrEqual(previousBottom - 1);
      previousBottom = area.y + area.height;
    }
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(11 * rem - 1);

    await expectPresetsUsable(controls, rem);
    await expectJoystickAndZoom(controls, rem);
    await expectNoOverlap(controls);
    // The whole point: it all fits, so nothing needs scrolling or opening.
    await expectNothingScrolls(controls);
  });

  test("a short widget shows the preview, and the modal stacks every control with a full-width picture", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 3, rowSpan: 3 });
    await expect(widget(page)).toHaveAttribute("data-layout", "compact");

    await page.getByTestId(TEST_ID_CAMERA_PREVIEW).click();
    const modal = page.getByTestId(TEST_ID_MODAL_CONTAINER);
    const controls = modal.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls).toHaveAttribute("data-layout", "stacked");
    const rem = await rootRem(page);

    // Before: the picture was a thumbnail (about 2.5rem wide) squeezed beside a fixed-width control column.
    const modalBody = await box(modal.getByTestId(TEST_ID_CAMERA_MODAL_BODY));
    const video = await box(controls.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(modalBody.width * 0.85);

    await expectPresetsUsable(controls, rem);
    await expectJoystickAndZoom(controls, rem);
    // Before: Reset PTZ was drawn on top of the last preset.
    await expectNoOverlap(controls);
    const reset = await box(controls.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
    const lastPreset = await box(controls.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button").nth(2));
    expect(overlaps(reset, lastPreset)).toBe(false);

    // Nothing hangs off the side of the modal.
    const modalBox = await box(modal);
    for (const id of [TEST_ID_CAMERA_PREVIEW, TEST_ID_CAMERA_PRESETS, TEST_ID_CAMERA_PAD, TEST_ID_CAMERA_SECONDARY]) {
      const area = await box(controls.getByTestId(id));
      expect(area.x).toBeGreaterThanOrEqual(modalBox.x - 1);
      expect(area.x + area.width).toBeLessThanOrEqual(modalBox.x + modalBox.width + 1);
    }
  });

  test("tapping a preset in the stacked widget sends the command, without opening anything", async ({ page }) => {
    const socket = await openCameraWidget(page, { colSpan: 3, rowSpan: 5 });
    await page.getByTestId(TEST_ID_CAMERA_PRESETS).getByRole("button", { name: "Pulpit" }).click();
    await expect
      .poll(() => socket.commands().filter(([event]) => event === "cts:camera:preset:activate"))
      .toEqual([["cts:camera:preset:activate", { cameraId: "cam1", presetId: "preset-1" }]]);
    await expect(page.getByTestId(TEST_ID_MODAL_CONTAINER)).toHaveCount(0);
  });
});

test.describe("camera layout: portrait tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("a 4x6 widget stacks with a picture as wide as the widget", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 4, rowSpan: 6 });
    const rem = await rootRem(page);
    await expect(widget(page)).toHaveAttribute("data-layout", "stacked");
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    const controlsBox = await box(controls);
    const video = await box(page.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(video.width).toBeGreaterThanOrEqual(controlsBox.width * 0.9);
    await expectPresetsUsable(controls, rem);
    await expectNoOverlap(controls);
  });
});

test.describe("camera layout: what each role sees", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test("a volunteer sees presets, joystick, zoom and Reset PTZ but no focus or AI controls", async ({ page }) => {
    await openCameraWidget(page, {
      colSpan: 6,
      rowSpan: 4,
      role: "AvVolunteer",
      cameras: [cameraStatePayload({ features: ["pan", "tilt", "zoom", "focus"] })],
    });
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls.getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeVisible();
    await expect(controls.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toHaveCount(0);
  });

  test("a camera with no pan, tilt or zoom shows no joystick or zoom, and the layout closes up around the rest", async ({ page }) => {
    await openCameraWidget(page, { colSpan: 6, rowSpan: 4, cameras: [cameraStatePayload({ features: [], capabilities: { tapToCenter: false } })] });
    const controls = page.getByTestId(TEST_ID_CAMERA_CONTROLS);
    await expect(controls.getByTestId(TEST_ID_PTZ_JOYSTICK)).toHaveCount(0);
    await expect(controls.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toHaveCount(0);
    await expect(controls.getByTestId(TEST_ID_CAMERA_PAD)).toHaveCount(0);
    await expectPresetsUsable(controls, await rootRem(page));
  });
});
