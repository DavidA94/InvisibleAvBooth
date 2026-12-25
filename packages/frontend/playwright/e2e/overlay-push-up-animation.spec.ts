import { test, expect, type Page } from "@playwright/test";
import { openOverlay, type OverlaySender } from "../support/routes/overlay";
import { OVERLAY_TEST_VERSES, overlayScriptureItemPayload } from "../fixtures/payloads/lowerThird";
import { STO_LOWER_THIRD_PUSH_UP, STO_LOWER_THIRD_SHOW } from "@invisible-av-booth/shared";

/**
 * Push-up animation between scripture items of different heights and plate widths (lower-thirds spec
 * Req 6.6, 6.17). Needs a real browser: the bug it guards is a mismatch between where the old text is
 * measured and where it ends up after the plate changes width, which only exists with real line wrapping.
 *
 * History: `pushUp` once measured how far the old text travels BEFORE switching the plate width, so a
 * width change made the new text overshoot the plate (narrow to wide, ~63 px) or stop short and jump
 * (wide to narrow, ~69 px). Same-width push-ups were always within a couple of pixels.
 *
 * Durations and speeds are deliberately NOT asserted: they follow the height change (existing behavior,
 * see design.md) and are a matter of taste, not correctness.
 */

test.use({ viewport: { width: 1920, height: 1080 } });

/** Final resting position and overscroll: more than a rounding error. The broken ordering produced 60+. */
const TOLERANCE_PX = 4;
/**
 * "Jump" compares the last animated frame with the first frame after cleanup, so it includes one frame of
 * legitimate motion: the text moves up to about 250 px/s, roughly 4-5 px per 60 Hz frame. The broken
 * ordering produced 63-69 px, so 10 separates them cleanly.
 */
const JUMP_TOLERANCE_PX = 10;

interface PushResult {
  overscrollPx: number;
  jumpAtEndPx: number;
  finalNewTopPx: number;
  sampledFrames: number;
}

/**
 * Show `from`, push `to` over it, and sample every frame of the push: how far above the plate the new
 * text ever gets (overscroll), and how far it moves in the frame after the animation ends (jump).
 */
async function measurePush(page: Page, send: OverlaySender, from: Record<string, unknown>, to: Record<string, unknown>): Promise<PushResult> {
  send(STO_LOWER_THIRD_SHOW, { item: from, skipEntrance: true });
  await page.waitForSelector(".br-phase--visible");
  await page.evaluate(() => {
    const samples: Array<{ phase: string; newTop: number }> = [];
    (window as unknown as { __samples: typeof samples }).__samples = samples;
    const loop = (): void => {
      const wrapper = document.querySelector(".br-wrapper");
      const track = wrapper?.querySelector(".br-content-track");
      if (wrapper && track) {
        const contents = Array.from(track.querySelectorAll(":scope > .br-content"));
        const newest = contents[contents.length - 1];
        const phase = Array.from(wrapper.classList).find((name) => name.startsWith("br-phase--")) ?? "";
        if (newest) samples.push({ phase, newTop: newest.getBoundingClientRect().top - wrapper.getBoundingClientRect().top });
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  send(STO_LOWER_THIRD_PUSH_UP, { item: to });
  await page.waitForFunction(() => {
    const samples = (window as unknown as { __samples: Array<{ phase: string }> }).__samples;
    return samples.some((sample) => sample.phase === "br-phase--pushing") && samples[samples.length - 1]?.phase === "br-phase--visible";
  });
  const samples = await page.evaluate(() => (window as unknown as { __samples: Array<{ phase: string; newTop: number }> }).__samples);

  const pushing = samples.filter((sample) => sample.phase === "br-phase--pushing");
  const last = pushing[pushing.length - 1]!;
  const after = samples[samples.indexOf(last) + 1]!;
  return {
    overscrollPx: Math.max(0, -Math.min(...pushing.map((sample) => sample.newTop))),
    jumpAtEndPx: Math.abs(after.newTop - last.newTop),
    finalNewTopPx: after.newTop,
    sampledFrames: pushing.length,
  };
}

const { esther89, john314to15, john316 } = OVERLAY_TEST_VERSES;

test.describe("overlay push-up animation", () => {
  const cases = [
    { name: "narrow to WIDE (the long verse takes the wide plate)", from: john314to15, fromWide: false, to: esther89, toWide: true },
    { name: "WIDE to narrow", from: esther89, fromWide: true, to: john316, toWide: false },
    { name: "narrow to narrow (control: width unchanged)", from: john316, fromWide: false, to: esther89, toWide: false },
  ];

  for (const { name, from, fromWide, to, toWide } of cases) {
    test(`${name} lands exactly, with no overscroll and no jump`, async ({ page }) => {
      const send = await openOverlay(page);
      const result = await measurePush(page, send, overlayScriptureItemPayload("from", from, fromWide), overlayScriptureItemPayload("to", to, toWide));

      expect(result.sampledFrames).toBeGreaterThan(5);
      expect(result.overscrollPx).toBeLessThanOrEqual(TOLERANCE_PX);
      expect(result.jumpAtEndPx).toBeLessThanOrEqual(JUMP_TOLERANCE_PX);
      expect(Math.abs(result.finalNewTopPx)).toBeLessThanOrEqual(TOLERANCE_PX);
    });
  }

  test("the plate takes the incoming item's width", async ({ page }) => {
    const send = await openOverlay(page);
    await measurePush(page, send, overlayScriptureItemPayload("from", john316, false), overlayScriptureItemPayload("to", esther89, true));
    await expect(page.locator(".br-wrapper")).toHaveClass(/br-wrapper--wide/);
  });
});
