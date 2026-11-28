import { test, expect, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "../support/routes/auth";
import { authLoginSuccess } from "../fixtures/payloads/auth";
import { lowerThirdCommandResultPayload, lowerThirdStatePayload } from "../fixtures/payloads/lowerThird";
import {
  TEST_ID_BULK_SCRIPTURE_CANCEL,
  TEST_ID_BULK_SCRIPTURE_DIALOG,
  TEST_ID_BULK_SCRIPTURE_HINT,
  TEST_ID_BULK_SCRIPTURE_ROW,
  TEST_ID_BULK_SCRIPTURE_ROW_DELETE,
  TEST_ID_BULK_SCRIPTURE_ROW_ERROR,
  TEST_ID_BULK_SCRIPTURE_ROW_REORDER,
  TEST_ID_BULK_SCRIPTURE_SAVE,
  TEST_ID_CONFIRMATION_CANCEL_BUTTON,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
  TEST_ID_LOGIN_PASSWORD,
  TEST_ID_LOGIN_SUBMIT,
  TEST_ID_LOGIN_USERNAME,
  TEST_ID_LOWER_THIRD_ADD_BUTTON,
  TEST_ID_LOWER_THIRD_ADD_MENU,
  TEST_ID_LOWER_THIRD_WIDGET,
  TEST_ID_SCRIPTURE_BOOK_SELECT,
  TEST_ID_SCRIPTURE_CHAPTER_SELECT,
  TEST_ID_SCRIPTURE_VERSE_END_SELECT,
  TEST_ID_SCRIPTURE_VERSE_SELECT,
} from "../../src/constants/testIds";

/**
 * Bulk Scripture flow (lower-thirds-bulk-scripture spec): enter many references, order them, save them one
 * at a time, and recover when one fails. The backend is mocked: add-to-library commands are recorded and
 * acknowledged, optionally with a failure at a chosen position.
 */

const volunteerLogin = authLoginSuccess({ role: "AvVolunteer" });

// Book ids in the shared BIBLE_BOOKS table.
const PSALMS = 19;
const JOHN = 43;
const ROMANS = 45;

interface AddCommand {
  type: "add-to-library";
  input: { type: "Scripture"; content: { reference: { bookId: number; chapter: number; verse: number; verseEnd?: number } } };
}

interface SocketHandle {
  commands: () => AddCommand[];
}

/** `failAt` is the zero-based index of the add-to-library command that should be rejected. */
async function setupSocket(page: Page, options: { failAt?: number } = {}): Promise<SocketHandle> {
  const commands: AddCommand[] = [];
  await page.routeWebSocket("**/socket.io/*", (ws: WebSocketRoute) => {
    ws.send('0{"sid":"mock-ws-sid","upgrades":[],"pingInterval":25000,"pingTimeout":60000}');
    ws.onMessage((message) => {
      const text = typeof message === "string" ? message : "";
      if (text === "2") {
        ws.send("3");
        return;
      }
      if (text === "40") {
        ws.send('40{"sid":"mock-ws-sid"}');
        return;
      }
      if (text.includes('"cts:request:initial:state"')) {
        ws.send(`42["stc:lower-third:state",${JSON.stringify(lowerThirdStatePayload())}]`);
        return;
      }
      // Ack replies must be ACK packets ("43<id>"), not EVENT packets ("42<id>").
      const match = text.match(/^42(\d*)\["cts:lower-third:command",(.*)\]$/);
      if (match) {
        const index = commands.length;
        commands.push(JSON.parse(match[2]!) as AddCommand);
        const result = options.failAt === index ? lowerThirdCommandResultPayload("Item not found") : lowerThirdCommandResultPayload();
        ws.send(`43${match[1]}[${JSON.stringify(result)}]`);
      }
    });
  });
  return { commands: () => commands };
}

async function openDashboard(page: Page, options: { failAt?: number } = {}): Promise<SocketHandle> {
  await routeAuthLogin(page, volunteerLogin);
  await routeAuthCheck(page, volunteerLogin);
  await page.route("**/api/dashboards", (route) => route.fulfill({ json: [{ id: "default", name: "Main", description: "" }] }));
  await page.route("**/api/dashboards/*/layout", (route) =>
    route.fulfill({
      json: { version: 1, cells: [{ widgetId: "lower-thirds", title: "Lower Thirds", col: 0, row: 0, colSpan: 3, rowSpan: 3, roleMinimum: "AvVolunteer" }] },
    }),
  );
  const socket = await setupSocket(page, options);
  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("volunteer");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.getByTestId(TEST_ID_LOWER_THIRD_WIDGET)).toBeVisible({ timeout: 15000 });
  return socket;
}

async function openBulkDialog(page: Page): Promise<void> {
  await page.getByTestId(TEST_ID_LOWER_THIRD_ADD_BUTTON).click();
  await page
    .locator(".lt-add-option")
    .filter({ hasText: /^Bulk Scripture$/ })
    .click();
  await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toBeVisible();
}

// ion-button is a custom element, so Playwright's toBeDisabled/toBeEnabled do not see its state; Ionic mirrors it in aria-disabled.
const expectDisabled = (locator: Locator): Promise<void> => expect(locator).toHaveAttribute("aria-disabled", "true");
const expectEnabled = (locator: Locator): Promise<void> => expect(locator).not.toHaveAttribute("aria-disabled", "true");

const rows = (page: Page): Locator => page.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW);
const field = (row: Locator, testId: string): Locator => row.getByTestId(testId).locator("input");
const isFocused = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element === document.activeElement);

/**
 * Types a reference into row `index` using only the keyboard after the Book is picked: focus auto-advances
 * Book → Chapter → Verse → End. Leaves focus wherever the dialog sends it (the next row's Book when End is typed).
 */
async function typeReference(page: Page, index: number, book: string, chapter: number, verse: number, verseEnd?: number): Promise<void> {
  const row = rows(page).nth(index);
  await field(row, TEST_ID_SCRIPTURE_BOOK_SELECT).fill(book);
  await page.getByRole("option", { name: book, exact: true }).click();
  await page.keyboard.type(String(chapter));
  await page.keyboard.press("Enter");
  await page.keyboard.type(String(verse));
  await page.keyboard.press("Enter");
  if (verseEnd !== undefined) {
    await page.keyboard.type(String(verseEnd));
    await page.keyboard.press("Enter");
  }
}

const reference = (bookId: number, chapter: number, verse: number, verseEnd?: number): AddCommand => ({
  type: "add-to-library",
  input: { type: "Scripture", content: { reference: { bookId, chapter, verse, ...(verseEnd !== undefined ? { verseEnd } : {}) } } },
});

test.describe("Bulk Scripture — entering and saving", () => {
  test("typing references flows from End Verse into the next row, and Save sends them in order", async ({ page }) => {
    const socket = await openDashboard(page);
    await openBulkDialog(page);

    await expect(rows(page)).toHaveCount(1);
    await typeReference(page, 0, "John", 3, 16, 18);
    // A trailing blank row appears as soon as the first row is touched, and End Verse jumped into its Book.
    await expect(rows(page)).toHaveCount(2);
    await expect.poll(() => isFocused(field(rows(page).nth(1), TEST_ID_SCRIPTURE_BOOK_SELECT))).toBe(true);

    await typeReference(page, 1, "Romans", 8, 28, 30);
    await expect(rows(page)).toHaveCount(3);
    await expect.poll(() => isFocused(field(rows(page).nth(2), TEST_ID_SCRIPTURE_BOOK_SELECT))).toBe(true);

    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE).click();
    await expect.poll(() => socket.commands()).toEqual([reference(JOHN, 3, 16, 18), reference(ROMANS, 8, 28, 30)]);
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveCount(0);
  });

  test("a reference without an End Verse is saved without one", async ({ page }) => {
    const socket = await openDashboard(page);
    await openBulkDialog(page);
    await typeReference(page, 0, "John", 3, 16);
    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE).click();
    await expect.poll(() => socket.commands()).toEqual([reference(JOHN, 3, 16)]);
  });

  test("an incomplete row blocks Save and is flagged once focus leaves it", async ({ page }) => {
    await openDashboard(page);
    await openBulkDialog(page);
    await field(rows(page).first(), TEST_ID_SCRIPTURE_BOOK_SELECT).fill("John");
    await page.getByRole("option", { name: "John", exact: true }).click();
    await expectDisabled(page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE));

    await field(rows(page).nth(1), TEST_ID_SCRIPTURE_BOOK_SELECT).click();
    await expect(rows(page).first()).toHaveAttribute("data-state", "incomplete");
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_HINT)).toHaveText("1 row needs attention");
    await expectDisabled(page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE));
  });
});

// On touch devices react-select blurs the field after every selection (blurInputOnSelect). The jump from End
// Verse into the next row's Book is made inside that same event, so the keyboard must stay up there too.
test.describe("Bulk Scripture — touch device", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 800 } });

  test("tapping an End Verse moves focus to the next row's Book", async ({ page }) => {
    await openDashboard(page);
    await openBulkDialog(page);
    const first = rows(page).first();

    await field(first, TEST_ID_SCRIPTURE_BOOK_SELECT).fill("John");
    await page.getByRole("option", { name: "John", exact: true }).tap();
    await page.keyboard.type("3");
    await page.getByRole("option", { name: "3", exact: true }).tap();
    await page.keyboard.type("16");
    await page.getByRole("option", { name: "16", exact: true }).tap();
    await expect.poll(() => isFocused(field(first, TEST_ID_SCRIPTURE_VERSE_END_SELECT))).toBe(true);

    await page.keyboard.type("18");
    await page.getByRole("option", { name: "18", exact: true }).tap();
    await expect.poll(() => isFocused(field(rows(page).nth(1), TEST_ID_SCRIPTURE_BOOK_SELECT))).toBe(true);
  });
});

test.describe("Bulk Scripture — reorder and delete", () => {
  test("deleting a row and dragging another change the order Save sends", async ({ page }) => {
    const socket = await openDashboard(page);
    await openBulkDialog(page);
    await typeReference(page, 0, "John", 3, 16, 18);
    await typeReference(page, 1, "Romans", 8, 28, 30);
    await typeReference(page, 2, "Psalms", 23, 1, 3);
    await expect(rows(page)).toHaveCount(4);

    // Delete Romans.
    await rows(page).nth(1).getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE).click();
    await expect(rows(page)).toHaveCount(3);

    // Drag the first row's handle below the second row (Ionic's reorder gesture follows the mouse).
    const handle = rows(page).first().getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER);
    const target = rows(page).nth(1);
    const from = (await handle.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 10, { steps: 5 });
    await page.mouse.move(from.x + from.width / 2, to.y + to.height - 4, { steps: 15 });
    await page.mouse.up();

    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE).click();
    await expect.poll(() => socket.commands()).toEqual([reference(PSALMS, 23, 1, 3), reference(JOHN, 3, 16, 18)]);
  });
});

test.describe("Bulk Scripture — cancel guard", () => {
  test("cancel closes at once with one reference and asks first with two", async ({ page }) => {
    await openDashboard(page);

    await openBulkDialog(page);
    await typeReference(page, 0, "John", 3, 16);
    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_CANCEL).click();
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveCount(0);

    await openBulkDialog(page);
    await typeReference(page, 0, "John", 3, 16);
    await typeReference(page, 1, "Romans", 8, 28);
    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_CANCEL).click();
    await expect(page.getByText("Discard 2 references?")).toBeVisible();

    await page.getByTestId(TEST_ID_CONFIRMATION_CANCEL_BUTTON).click();
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toBeVisible();
    await expect(rows(page)).toHaveCount(3);

    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_CANCEL).click();
    await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveCount(0);
  });
});

test.describe("Bulk Scripture — failure partway", () => {
  test("stops at the failed row, keeps it and the rest in order, and unlocks", async ({ page }) => {
    const socket = await openDashboard(page, { failAt: 2 });
    await openBulkDialog(page);
    await typeReference(page, 0, "John", 3, 16, 18);
    await typeReference(page, 1, "Romans", 8, 28, 30);
    await typeReference(page, 2, "Psalms", 23, 1, 3);
    await typeReference(page, 3, "John", 1, 1, 5);

    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE).click();

    // Rows 1 and 2 are saved and gone; the failed row and the one after it remain, plus the trailing blank row.
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first()).toHaveAttribute("data-state", "failed");
    await expect(rows(page).first().getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_ERROR)).toHaveText("Item not found");
    expect(socket.commands()).toEqual([reference(JOHN, 3, 16, 18), reference(ROMANS, 8, 28, 30), reference(PSALMS, 23, 1, 3)]);

    // Everything is unlocked and Save is available again.
    await expectEnabled(page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE));
    await expectEnabled(page.getByTestId(TEST_ID_BULK_SCRIPTURE_CANCEL));
    await expectEnabled(rows(page).first().getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE));

    // Saving again resumes at the failed row (the mock now accepts it) and finishes.
    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_SAVE).click();
    await expect(page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG)).toHaveCount(0);
    expect(socket.commands().slice(3)).toEqual([reference(PSALMS, 23, 1, 3), reference(JOHN, 1, 1, 5)]);
  });
});

test.describe("Bulk Scripture — layout", () => {
  async function addOneRow(page: Page): Promise<void> {
    await field(rows(page).first(), TEST_ID_SCRIPTURE_BOOK_SELECT).fill("John");
    await page.getByRole("option", { name: "John", exact: true }).click();
    await page.keyboard.type("3");
    await page.keyboard.press("Enter");
    await page.keyboard.type("16");
    await page.keyboard.press("Enter");
    await page.keyboard.type("18");
    await page.keyboard.press("Enter");
    // Leave the row so no keyboard-focus state affects measurements.
    await page.getByTestId(TEST_ID_BULK_SCRIPTURE_DIALOG).click({ position: { x: 2, y: 2 } });
  }

  // A select whose value, clear X and chevron do not fit wraps to two lines and grows well past the 2.5rem control height.
  const controlHeightRem = (locator: Locator): Promise<number> =>
    locator.evaluate((element) => {
      const control = element.querySelector('[class*="-control"]')!;
      return control.getBoundingClientRect().height / parseFloat(getComputedStyle(document.documentElement).fontSize);
    });

  const expectSingleLineFields = async (row: Locator): Promise<void> => {
    for (const testId of [
      TEST_ID_SCRIPTURE_BOOK_SELECT,
      TEST_ID_SCRIPTURE_CHAPTER_SELECT,
      TEST_ID_SCRIPTURE_VERSE_SELECT,
      TEST_ID_SCRIPTURE_VERSE_END_SELECT,
    ]) {
      expect(await controlHeightRem(row.getByTestId(testId)), testId).toBeLessThan(2.6);
    }
  };

  const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => (await locator.boundingBox())!;

  test("narrow screens stack the fields with the icons on the left", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    await openBulkDialog(page);
    await addOneRow(page);

    const row = rows(page).first();
    await expect(row).toHaveClass(/bulk-row-narrow/);
    await expectSingleLineFields(row);
    const book = await box(row.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT));
    const chapter = await box(row.getByTestId(TEST_ID_SCRIPTURE_CHAPTER_SELECT));
    const verse = await box(row.getByTestId(TEST_ID_SCRIPTURE_VERSE_SELECT));
    const end = await box(row.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT));
    expect(chapter.y).toBeGreaterThan(book.y);
    expect(verse.y).toBeGreaterThan(chapter.y);
    expect(end.y).toBeGreaterThan(verse.y);

    const trash = await box(row.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE));
    const handle = await box(row.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_REORDER));
    expect(trash.x).toBeLessThan(book.x);
    expect(handle.x).toBeLessThan(book.x);
    expect(await row.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  });

  test("wide screens put the four fields on one line with the trash on the right", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDashboard(page);
    await openBulkDialog(page);
    await addOneRow(page);

    const row = rows(page).first();
    await expect(row).toHaveClass(/bulk-row-wide/);
    await expectSingleLineFields(row);
    const book = await box(row.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT));
    const chapter = await box(row.getByTestId(TEST_ID_SCRIPTURE_CHAPTER_SELECT));
    const verse = await box(row.getByTestId(TEST_ID_SCRIPTURE_VERSE_SELECT));
    const end = await box(row.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT));
    for (const other of [chapter, verse, end]) expect(Math.abs(other.y - book.y)).toBeLessThan(4);
    expect(book.x).toBeLessThan(chapter.x);
    expect(chapter.x).toBeLessThan(verse.x);
    expect(verse.x).toBeLessThan(end.x);

    const trash = await box(row.getByTestId(TEST_ID_BULK_SCRIPTURE_ROW_DELETE));
    expect(trash.x).toBeGreaterThan(end.x);
  });

  // The 30rem threshold is derived from CSS minimums, not measured: this checks it at several widths. Whenever
  // the dialog chooses the wide layout, nothing may overflow the row, and the four fields must share one line.
  for (const width of [480, 560, 640, 720, 800, 900, 1024, 1100, 1280]) {
    test(`at ${width}px the chosen layout never overflows`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await openDashboard(page);
      await openBulkDialog(page);
      await addOneRow(page);

      const row = rows(page).first();
      const layoutClass = (await row.getAttribute("class")) ?? "";
      expect(await row.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await expectSingleLineFields(row);
      if (layoutClass.includes("bulk-row-wide")) {
        const book = await box(row.getByTestId(TEST_ID_SCRIPTURE_BOOK_SELECT));
        const end = await box(row.getByTestId(TEST_ID_SCRIPTURE_VERSE_END_SELECT));
        expect(Math.abs(end.y - book.y)).toBeLessThan(4);
        const rowBox = await box(row);
        expect(end.x + end.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
      }
    });
  }
});

test.describe("Bulk Scripture — Add menu", () => {
  test("lists four options at the project's 1rem text size, none truncated or clipped, with Bulk Scripture last", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openDashboard(page);
    await page.getByTestId(TEST_ID_LOWER_THIRD_ADD_BUTTON).click();

    const options = page.getByRole("menuitem");
    await expect(options).toHaveCount(4);
    await expect(options.last()).toHaveText("Bulk Scripture");

    const measured = await options.evaluateAll((elements) => {
      const rootSize = getComputedStyle(document.documentElement).fontSize;
      return elements.map((element) => ({
        text: element.textContent,
        fontSize: getComputedStyle(element).fontSize,
        rootSize,
        truncated: element.scrollWidth > element.clientWidth,
      }));
    });
    for (const option of measured) {
      expect(option.fontSize, option.text ?? "").toBe(option.rootSize);
      expect(option.truncated, option.text ?? "").toBe(false);
    }

    // Clipping: every option must be what is actually on top at its centre, and inside the viewport.
    for (let index = 0; index < 4; index++) {
      const option = options.nth(index);
      await expect(option).toBeInViewport();
      const onTop = await option.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return element === top || element.contains(top);
      });
      expect(onTop).toBe(true);
    }
    await expect(page.getByTestId(TEST_ID_LOWER_THIRD_ADD_MENU)).toBeVisible();
  });
});
