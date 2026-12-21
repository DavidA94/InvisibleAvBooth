/**
 * Manage Streams privacy: what the tablet actually sends when the operator taps Go Live.
 *
 * Regression for 2026-12-20: "Public" was picked in this dropdown, but the choice never left the
 * browser and the broadcast went live "Unlisted". The backend now requires an explicit privacy on
 * every start (it never falls back to the admin default), so these tests pin the frontend half:
 * the value shown in the row is the value sent, every time.
 */
import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "../support/routes/auth";
import { routeSocketIo, routeDashboardApi } from "../support/routes/obs";
import type { MockSocketHandle } from "../support/routes/obs";
import { authLoginSuccess } from "../fixtures/payloads/auth";
import { sessionManifestFilled } from "../fixtures/payloads/session";
import { routeTemplatesApi } from "../support/routes/template";
import { platformStateIdle, platformReadinessDefault } from "../fixtures/payloads/platform";
import {
  TEST_ID_LOGIN_USERNAME,
  TEST_ID_LOGIN_PASSWORD,
  TEST_ID_LOGIN_SUBMIT,
  TEST_ID_DASHBOARD_GRID,
  TEST_ID_MANAGE_STREAMS_BUTTON,
  TEST_ID_MANAGE_STREAMS_MODAL,
  TEST_ID_PLATFORM_ROW,
  TEST_ID_PLATFORM_START_ALL,
  TEST_ID_PLATFORM_PRIVACY_SELECT,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
} from "../../src/constants/testIds";

async function openManageStreams(page: Page, role: "AvPowerUser" | "AvVolunteer"): Promise<MockSocketHandle> {
  const login = authLoginSuccess({ role });
  await routeAuthLogin(page, login);
  await routeAuthCheck(page, login);
  await routeDashboardApi(page);
  await routeTemplatesApi(page);
  const handle = await routeSocketIo(page, undefined, sessionManifestFilled());

  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("operator");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.getByTestId(TEST_ID_DASHBOARD_GRID)).toBeVisible({ timeout: 15000 });

  handle.sendRaw("stc:platform:state", platformStateIdle());
  handle.sendRaw("stc:platform:readiness", platformReadinessDefault());

  await page.getByTestId(TEST_ID_MANAGE_STREAMS_BUTTON).click();
  await expect(page.getByTestId(TEST_ID_MANAGE_STREAMS_MODAL)).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId(TEST_ID_PLATFORM_ROW)).toBeVisible();
  return handle;
}

async function startAll(page: Page): Promise<void> {
  await page.getByTestId(TEST_ID_PLATFORM_START_ALL).click();
  await page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON).click();
  await expect(page.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON)).not.toBeVisible({ timeout: 3000 });
}

test.describe("Manage Streams privacy", () => {
  test("the privacy picked in the dropdown is the privacy sent, and only for that start", async ({ page }) => {
    const handle = await openManageStreams(page, "AvPowerUser");

    await page.getByTestId(TEST_ID_PLATFORM_PRIVACY_SELECT).click();
    await page.getByRole("option", { name: "Public", exact: true }).click();
    await startAll(page);

    await expect.poll(() => handle.platformCommands).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "public" } }]);

    // The choice is not remembered: the dropdown is back on the default and the next start sends it.
    await expect(page.getByTestId(TEST_ID_PLATFORM_PRIVACY_SELECT)).toContainText("Unlisted");
    await startAll(page);
    await expect
      .poll(() => handle.platformCommands)
      .toEqual([
        { type: "startAll", privacyByPlatform: { youtube: "public" } },
        { type: "startAll", privacyByPlatform: { youtube: "unlisted" } },
      ]);
  });

  test("an untouched dropdown still sends the value it shows", async ({ page }) => {
    const handle = await openManageStreams(page, "AvPowerUser");

    await startAll(page);

    await expect.poll(() => handle.platformCommands).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "unlisted" } }]);
  });

  test("a volunteer sees the privacy as text and sends it", async ({ page }) => {
    const handle = await openManageStreams(page, "AvVolunteer");

    await expect(page.getByTestId(TEST_ID_PLATFORM_PRIVACY_SELECT)).toHaveCount(0);
    await expect(page.getByTestId(TEST_ID_PLATFORM_ROW)).toContainText("(Unlisted)", { useInnerText: true });
    await startAll(page);

    await expect.poll(() => handle.platformCommands).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "unlisted" } }]);
  });
});
