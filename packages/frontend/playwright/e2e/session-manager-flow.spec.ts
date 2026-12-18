import { test, expect, type Page } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "../support/routes/auth";
import { routeTemplatesApi } from "../support/routes/template";
import { createFakeSessionServer, routeSessionManagerDashboard } from "../support/routes/sessionManager";
import type { FakeSessionServer } from "../support/routes/sessionManager";
import { authLoginSuccess } from "../fixtures/payloads/auth";
import { obsStateDefault } from "../fixtures/payloads/obs";
import { sessionManagerStateDefault, sessionSummary } from "../fixtures/payloads/sessionManager";
import {
  TEST_ID_LOGIN_USERNAME,
  TEST_ID_LOGIN_PASSWORD,
  TEST_ID_LOGIN_SUBMIT,
  TEST_ID_SESSION_MANAGER_WIDGET,
  TEST_ID_SESSION_MANAGER_ROW,
  TEST_ID_SESSION_MANAGER_NEW_BUTTON,
  TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON,
  TEST_ID_SESSION_MANAGER_LOCK_STATUS,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
  TEST_ID_MODAL_HEADER,
  TEST_ID_CAMERA_RESET_PTZ_BUTTON,
  TEST_ID_EDIT_DETAILS_BUTTON,
  TEST_ID_MANIFEST_CLEAR,
  TEST_ID_MANIFEST_CANCEL,
} from "../../src/constants/testIds";

// Non-ADMIN: ADMIN users are redirected to /admin after login.
const volunteerLogin = authLoginSuccess({ role: "AvVolunteer" });

async function openDashboard(page: Page, server: FakeSessionServer, span?: { colSpan: number; rowSpan: number }): Promise<void> {
  await routeAuthLogin(page, volunteerLogin);
  await routeAuthCheck(page, volunteerLogin);
  await routeTemplatesApi(page);
  await routeSessionManagerDashboard(page, span);
  await server.attach(page);
  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("volunteer");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_WIDGET)).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW).first()).toBeVisible();
}

function row(page: Page, name: string): ReturnType<Page["getByTestId"]> {
  return page.getByTestId(TEST_ID_SESSION_MANAGER_ROW).filter({ hasText: name });
}

/** Swipe a row left with the mouse so its Delete action shows (pointer events, as the real gesture sends). */
async function swipeLeft(page: Page, name: string): Promise<void> {
  const box = (await row(page, name).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width - 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 90, y, { steps: 5 });
  await page.mouse.up();
}

test.describe("Session Manager", () => {
  test("loads another session with a tap and confirms it", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server);

    await expect(row(page, "Bob")).toHaveAttribute("aria-current", "true");
    await row(page, "Ann").click();

    await expect(row(page, "Ann")).toHaveAttribute("aria-current", "true");
    await expect(page.getByText("Loaded Ann")).toBeVisible();
    expect(server.commands()).toEqual([{ type: "select", sessionId: "s-ann" }]);
  });

  test("creates a new session that is selected", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server);

    await page.getByTestId(TEST_ID_SESSION_MANAGER_NEW_BUTTON).click();
    await expect(page.getByText("New session created")).toBeVisible();
    await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(3);
    await expect(row(page, "New Session")).toHaveAttribute("aria-current", "true");
  });

  test("deletes an empty session without asking, and asks before deleting one with data", async ({ page }) => {
    const server = createFakeSessionServer(
      sessionManagerStateDefault({
        sessions: [
          sessionSummary({ id: "s-empty" }),
          sessionSummary({ id: "s-ann", speaker: "Ann", lowerThirdCount: 1, hasData: true }),
          sessionSummary({ id: "s-bob", speaker: "Bob", hasData: true }),
        ],
        selectedId: "s-bob",
      }),
    );
    await openDashboard(page, server);

    await swipeLeft(page, "New Session");
    await page.getByRole("button", { name: "Delete New Session" }).click();
    await expect(page.getByText("Session deleted", { exact: true })).toBeVisible();
    await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(2);

    await swipeLeft(page, "Ann");
    await page.getByRole("button", { name: "Delete Ann" }).click();
    await expect(page.getByTestId(TEST_ID_MODAL_HEADER)).toHaveText("Delete Ann?");
    await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
    await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(1);
  });

  test("Delete All asks first, then leaves one empty session", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server);

    await page.getByTestId(TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON).click();
    await expect(page.getByTestId(TEST_ID_MODAL_HEADER)).toHaveText("Delete all sessions (2)?");
    await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
    await expect(page.getByText("All sessions cleared")).toBeVisible();
    await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(1);
    await expect(row(page, "New Session")).toBeVisible();
  });

  test("Delete All collapses several empty rows without asking", async ({ page }) => {
    const server = createFakeSessionServer(
      sessionManagerStateDefault({ sessions: [sessionSummary({ id: "e1" }), sessionSummary({ id: "e2" }), sessionSummary({ id: "e3" })], selectedId: "e1" }),
    );
    await openDashboard(page, server);
    await page.getByTestId(TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON).click();
    await expect(page.getByTestId(TEST_ID_MODAL_HEADER)).toHaveCount(0);
    await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(1);
  });

  test("Delete All with one empty session says there is nothing to clear", async ({ page }) => {
    const server = createFakeSessionServer(sessionManagerStateDefault({ sessions: [sessionSummary({ id: "e1" })], selectedId: "e1" }));
    await openDashboard(page, server);
    await page.getByTestId(TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON).click();
    await expect(page.getByText("Nothing to clear")).toBeVisible();
  });

  test("a mouse drag on a row does not load it", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server);
    await swipeLeft(page, "Ann");
    await expect(row(page, "Bob")).toHaveAttribute("aria-current", "true");
    expect(server.commands()).toEqual([]);
  });

  test("keyboard only: Tab from a row to its Delete, Enter, confirm", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server);

    await row(page, "Ann").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Delete Ann" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId(TEST_ID_MODAL_HEADER)).toHaveText("Delete Ann?");
    await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
    await expect.poll(() => server.commands()).toEqual([{ type: "delete", sessionId: "s-ann" }]);
  });

  test("at two columns wide both footer buttons stay visible and meet the touch-target size", async ({ page }) => {
    const server = createFakeSessionServer();
    await openDashboard(page, server, { colSpan: 2, rowSpan: 3 });
    for (const testId of [TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON, TEST_ID_SESSION_MANAGER_NEW_BUTTON]) {
      const button = page.getByTestId(testId);
      await expect(button).toBeInViewport();
      const box = (await button.boundingBox())!;
      // 2.75rem at the dashboard's current root font size (the dashboard may scale the root down).
      const minimum = await page.evaluate(() => 2.75 * parseFloat(getComputedStyle(document.documentElement).fontSize));
      expect(box.height).toBeGreaterThanOrEqual(minimum - 0.5);
    }
  });

  test.describe("live lock", () => {
    test("locks Session Manager, Reset PTZ and Clear All together while a platform starts, and unlocks them together", async ({ page }) => {
      const server = createFakeSessionServer();
      await openDashboard(page, server);
      const newButton = page.getByTestId(TEST_ID_SESSION_MANAGER_NEW_BUTTON);
      const resetPtz = page.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON);

      server.setLive("LIVESTREAM_ACTIVE");
      server.push("stc:platform:state", { platformType: "youtube", state: { status: "starting" } });

      await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).toHaveText("Locked while live. Stop the stream to change sessions.");
      await expect(newButton).toHaveAttribute("aria-disabled", "true");
      await expect(resetPtz).toHaveAttribute("data-state", "disabled");
      await page.getByTestId(TEST_ID_EDIT_DETAILS_BUTTON).click();
      await expect(page.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeDisabled();
      await page.getByTestId(TEST_ID_MANIFEST_CANCEL).click();

      // A greyed control still answers a tap with the reason. Playwright treats aria-disabled as "not enabled" and
      // would wait forever; a real finger is not stopped by it, so force the click.
      await newButton.click({ force: true });
      await expect(page.getByText("Creating a session cannot be done while a livestream is in progress")).toBeVisible();

      // Deleting a session that is not loaded is still allowed.
      await swipeLeft(page, "Ann");
      await page.getByRole("button", { name: "Delete Ann" }).click();
      await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
      await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_ROW)).toHaveCount(1);

      server.setLive(null);
      server.push("stc:platform:state", { platformType: "youtube", state: { status: "idle" } });
      await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).toHaveCount(0);
      await expect(newButton).not.toHaveAttribute("aria-disabled");
      await expect(resetPtz).toHaveAttribute("data-state", "ready");
      await page.getByTestId(TEST_ID_EDIT_DETAILS_BUTTON).click();
      await expect(page.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeEnabled();
    });

    test("while recording, the status line says how to unlock", async ({ page }) => {
      const server = createFakeSessionServer();
      await openDashboard(page, server);
      server.push("stc:obs:state", obsStateDefault({ recording: true }));
      await expect(page.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).toHaveText("Locked while recording. Stop recording to change sessions.");
    });
  });

  test("a second tablet follows the change without a toast", async ({ browser }) => {
    const server = createFakeSessionServer();
    const sender = await browser.newPage();
    const other = await browser.newPage();
    try {
      await openDashboard(sender, server);
      await openDashboard(other, server);

      await row(sender, "Ann").click();
      await expect(sender.getByText("Loaded Ann")).toBeVisible();

      await expect(row(other, "Ann")).toHaveAttribute("aria-current", "true");
      await expect(other.getByText("Loaded Ann")).toHaveCount(0);
    } finally {
      await sender.close();
      await other.close();
    }
  });
});
