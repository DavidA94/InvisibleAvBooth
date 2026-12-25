import { test, expect, type Locator, type Page } from "@playwright/test";
import type { LowerThirdStatePayload } from "../fixtures/payloads/lowerThird";
import { lowerThirdStatePayload, scriptureItemPayload, stepTargetPayload, extraVersePayload, verseStepPayload } from "../fixtures/payloads/lowerThird";
import { openLowerThirdWidget } from "../support/routes/lowerThird";
import {
  TEST_ID_LOWER_THIRD_EXPAND_BUTTON,
  TEST_ID_LOWER_THIRD_EXPANDED_DISMISS_AND_CLOSE_BUTTON,
  TEST_ID_LOWER_THIRD_EXPANDED_STRIP,
  TEST_ID_LOWER_THIRD_EXPANDED_VERSES,
  TEST_ID_LOWER_THIRD_EXPANDED_VIEW,
  TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW,
  TEST_ID_LOWER_THIRD_OUTSIDE_PLAN_TAG,
  TEST_ID_LOWER_THIRD_PAGINATION,
  TEST_ID_LOWER_THIRD_ROW_OUTSIDE_PLAN,
  TEST_ID_LOWER_THIRD_STEP_NEXT_ROW,
  TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW,
} from "../../src/constants/testIds";

/**
 * Verse Stepping in the Expanded View (lower-thirds spec Req 5.28-5.40), at a portrait tablet size,
 * which is the layout this feature is designed around.
 *
 * Backend behavior (what a step does, which rows are offered) is covered by the backend integration
 * tests. Here the server's answers are pushed as state, and the tests check what the volunteer sees and
 * what the page sends.
 */

test.use({ viewport: { width: 820, height: 1180 } });

const NEXT_VERSE_TARGET = stepTargetPayload({
  reference: { bookId: 43, chapter: 3, verse: 17 },
  hintText: "For God sent not his Son into the world to condemn the world.",
  crossesChapter: false,
});

/** First planned page: previous row only (a chapter back), next-page preview below the page controls. */
const firstPage = (): LowerThirdStatePayload =>
  lowerThirdStatePayload({ active: scriptureItemPayload(1), phase: "visible", verseStep: verseStepPayload({ previous: stepTargetPayload() }) });
/** Last planned page: next row only. */
const lastPage = (): LowerThirdStatePayload =>
  lowerThirdStatePayload({ active: scriptureItemPayload(2), phase: "visible", verseStep: verseStepPayload({ next: NEXT_VERSE_TARGET }) });
/** An Extra Verse on screen (John 2:25), stepped from the first page: return row below, further-back row above. */
const outsideBefore = (): LowerThirdStatePayload =>
  lowerThirdStatePayload({
    active: scriptureItemPayload(1),
    phase: "visible",
    verseStep: verseStepPayload({
      outside: extraVersePayload(),
      previous: stepTargetPayload({
        reference: { bookId: 43, chapter: 2, verse: 24 },
        crossesChapter: false,
        hintText: "But Jesus did not commit himself unto them",
      }),
      next: stepTargetPayload({
        kind: "return",
        reference: { bookId: 43, chapter: 3, verse: 14, verseEnd: 15 },
        hintText: "And as Moses lifted up the serpent",
        crossesChapter: true,
      }),
    }),
  });

async function openExpanded(page: Page, state: object): Promise<Awaited<ReturnType<typeof openLowerThirdWidget>>> {
  const socket = await openLowerThirdWidget(page, state);
  await page.getByTestId(TEST_ID_LOWER_THIRD_EXPAND_BUTTON).click();
  await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VIEW)).toBeVisible();
  return socket;
}

async function rootFontSize(page: Page): Promise<number> {
  return page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const result = await locator.boundingBox();
  if (!result) throw new Error("element has no box");
  return result;
}

test.describe("Verse Stepping — layout (portrait tablet)", () => {
  test("first page: page controls and next-page preview on the left, one previous row on the right", async ({ page }) => {
    await openExpanded(page, firstPage());

    const pagination = await box(page.getByTestId(TEST_ID_LOWER_THIRD_PAGINATION).last());
    const preview = page.getByTestId(TEST_ID_LOWER_THIRD_NEXT_PAGE_PREVIEW);
    await expect(preview).toContainText("John 3:16: For God so loved the world");
    const previous = page.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW);
    await expect(previous).toContainText("John 2:25");
    await expect(previous).toContainText("New chapter");
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toHaveCount(0);

    const strip = await box(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP));
    const previousBox = await box(previous);
    // Right column: starts in the right half of the strip; the page controls are on the left.
    expect(previousBox.x).toBeGreaterThan(strip.x + strip.width / 2 - 1);
    expect(pagination.x + pagination.width).toBeLessThan(previousBox.x);
    // Row 1 beside row 1.
    expect(Math.abs(previousBox.y - pagination.y)).toBeLessThan(await rootFontSize(page));
  });

  test("every control in the strip is at least 2.75rem tall", async ({ page }) => {
    await openExpanded(page, outsideBefore());
    const rem = await rootFontSize(page);
    for (const row of [TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW, TEST_ID_LOWER_THIRD_STEP_NEXT_ROW]) {
      expect((await box(page.getByTestId(row))).height).toBeGreaterThanOrEqual(2.75 * rem - 1);
    }
  });

  test("rows never move: previous is the top slot and next the bottom slot in every state", async ({ page }) => {
    const socket = await openExpanded(page, firstPage());
    // Offsets are measured from the strip's own top: the body text above changes height between states.
    const offsetOf = async (testId: string): Promise<number> =>
      (await box(page.getByTestId(testId))).y - (await box(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP))).y;
    const topOnFirstPage = await offsetOf(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW);

    socket.sendLowerThirdState(lastPage());
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toBeVisible();
    const bottomOnLastPage = await offsetOf(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW);
    expect(bottomOnLastPage).toBeGreaterThan(topOnFirstPage);

    socket.sendLowerThirdState(outsideBefore());
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toBeVisible();
    // Both rows exist now, in the same two slots they occupied before.
    expect(Math.abs((await offsetOf(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)) - topOnFirstPage)).toBeLessThan(2);
    expect(Math.abs((await offsetOf(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)) - bottomOnLastPage)).toBeLessThan(2);
  });

  test("the rows stay put on screen while stepping through short verses of different lengths", async ({ page }) => {
    const shortVerse = (text: string): LowerThirdStatePayload =>
      lowerThirdStatePayload({
        active: scriptureItemPayload(1),
        phase: "visible",
        verseStep: verseStepPayload({
          outside: extraVersePayload({ verse: { verseNumber: 25, text } }),
          previous: stepTargetPayload(),
          next: stepTargetPayload({ kind: "return", reference: { bookId: 43, chapter: 3, verse: 14, verseEnd: 15 } }),
        }),
      });
    const socket = await openExpanded(page, shortVerse("Jesus wept."));
    const before = await box(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW));

    socket.sendLowerThirdState(shortVerse("And needed not that any should testify of man: for he knew what was in man, and he spoke to them."));
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VERSES)).toContainText("he spoke to them");
    const after = await box(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW));

    expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  });

  test("the next-verse row keeps a clear gap above Dismiss and close", async ({ page }) => {
    await openExpanded(page, lastPage());
    const rem = await rootFontSize(page);
    const next = await box(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW));
    const dismiss = await box(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_DISMISS_AND_CLOSE_BUTTON));
    // Vertical gap between the bottom of the row and the top of the footer button.
    expect(dismiss.y - (next.y + next.height)).toBeGreaterThanOrEqual(1.5 * rem);
  });

  test("stacks on a narrow screen: page controls first, then the two rows full width, in the same order", async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 900 });
    await openExpanded(page, outsideBefore());

    const strip = page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP);
    await expect(strip).toHaveAttribute("data-state", "stacked");
    const pagination = await box(page.getByTestId(TEST_ID_LOWER_THIRD_PAGINATION).last());
    const previous = await box(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW));
    const next = await box(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW));
    const stripBox = await box(strip);
    expect(previous.y).toBeGreaterThan(pagination.y + pagination.height - 1);
    expect(next.y).toBeGreaterThan(previous.y + previous.height - 1);
    // Full width of the strip (within a pixel of padding/border).
    expect(previous.width).toBeGreaterThan(stripBox.width - 4);
  });

  test("side by side on a tablet", async ({ page }) => {
    await openExpanded(page, firstPage());
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_STRIP)).toHaveAttribute("data-state", "side-by-side");
  });
});

test.describe("Verse Stepping — behavior", () => {
  test("tapping the previous row sends step-verse previous", async ({ page }) => {
    const socket = await openExpanded(page, firstPage());
    await page.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW).click();
    await expect.poll(() => socket.commands()).toEqual([{ type: "step-verse", direction: "previous" }]);
  });

  test("when the server says an Extra Verse is on screen, the body, tag and widget row follow", async ({ page }) => {
    const socket = await openExpanded(page, firstPage());
    socket.sendLowerThirdState(outsideBefore());

    const verses = page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VERSES);
    await expect(verses).toContainText("And needed not that any should testify of man");
    await expect(verses).not.toContainText("And as Moses lifted up");
    const view = page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VIEW);
    await expect(view).toContainText("John 2:25");
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_OUTSIDE_PLAN_TAG)).toBeVisible();
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_ROW_OUTSIDE_PLAN)).toContainText("Outside planned verses");
    // Page controls are disabled outside the plan; the next row is the way back and says where it leads.
    await expect(view.getByLabel("Next page")).toBeDisabled();
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toContainText("Back to John 3:14-15");
    // The modal stayed open through the step.
    await expect(view).toBeVisible();
  });

  test("the return restores the planned page and removes the tag", async ({ page }) => {
    const socket = await openExpanded(page, outsideBefore());
    await page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW).click();
    await expect.poll(() => socket.commands()).toEqual([{ type: "step-verse", direction: "next" }]);

    socket.sendLowerThirdState(firstPage());
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VERSES)).toContainText("And as Moses lifted up");
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_OUTSIDE_PLAN_TAG)).toHaveCount(0);
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VIEW).getByLabel("Next page")).toBeEnabled();
  });

  test("rows are disabled while a transition is in progress", async ({ page }) => {
    const socket = await openExpanded(page, firstPage());
    socket.sendLowerThirdState(lowerThirdStatePayload({ ...firstPage(), phase: "showing", transitionLocked: true }));
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_PREVIOUS_ROW)).toBeDisabled();
  });

  test("shows a New book tag for a jump across books", async ({ page }) => {
    await openExpanded(
      page,
      lowerThirdStatePayload({
        active: scriptureItemPayload(2),
        phase: "visible",
        verseStep: verseStepPayload({ next: stepTargetPayload({ reference: { bookId: 44, chapter: 1, verse: 1 }, crossesBook: true, crossesChapter: true }) }),
      }),
    );
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toContainText("New book");
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_STEP_NEXT_ROW)).toContainText("Acts 1:1");
  });

  test("closes when the item is cleared, whether or not an Extra Verse is on screen", async ({ page }) => {
    const socket = await openExpanded(page, outsideBefore());
    socket.sendLowerThirdState(lowerThirdStatePayload({ active: null, phase: "hidden" }));
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_EXPANDED_VIEW)).toBeHidden();
  });
});
