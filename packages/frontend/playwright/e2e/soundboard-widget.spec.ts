import { test, expect, type Page, type WebSocketRoute } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "../support/routes/auth";
import { authLoginSuccess } from "../fixtures/payloads/auth";
import { TEST_ID_LOGIN_USERNAME, TEST_ID_LOGIN_PASSWORD, TEST_ID_LOGIN_SUBMIT } from "../../src/constants/testIds";

const volunteerLogin = authLoginSuccess({ role: "AvVolunteer" });
const powerUserLogin = authLoginSuccess({ role: "AvPowerUser" });

/** A mixer with `count` channels named "Channel n", for the pagination and layout tests. */
function manyChannelsState(count: number): Record<string, unknown> {
  return mixerState({
    channelCount: count,
    channels: Array.from({ length: count }, (_, index) => ({
      channel: index + 1,
      name: `Channel ${index + 1}`,
      fader: 0.5,
      faderDb: -10,
      muted: false,
      gainDb: 0,
    })),
  });
}

function mixerState(overrides: Record<string, unknown> = {}) {
  return {
    mixerId: "mix1",
    connected: true,
    model: "behringer-xair",
    channelCount: 3,
    capabilities: { features: ["gain-control", "channel-metering"], gainRange: { minDb: -12, maxDb: 60 } },
    channels: [
      { channel: 1, name: "Vocals", fader: 0.5, faderDb: -10, muted: false, gainDb: 0 },
      { channel: 2, name: "Guitar", fader: 0.75, faderDb: 0, muted: true, gainDb: 12 },
      { channel: 3, name: "Drums", fader: 0.4, faderDb: -15, muted: false, gainDb: 6 },
    ],
    presets: [{ id: "p1", name: "Singers", sortOrder: 0 }],
    activePresetId: null,
    ...overrides,
  };
}

async function setupSocket(page: Page, initial = [mixerState()]): Promise<{ lastSet: () => unknown; lastPresetActivate: () => unknown }> {
  let lastSet: unknown = null;
  let lastPresetActivate: unknown = null;
  let active: string | null = null;

  await page.routeWebSocket("**/socket.io/*", (ws: WebSocketRoute) => {
    ws.send('0{"sid":"mock-ws-sid","upgrades":[],"pingInterval":25000,"pingTimeout":60000}');
    ws.onMessage((message) => {
      const text = typeof message === "string" ? message : "";
      if (text === "2") return ws.send("3");
      if (text === "40") return ws.send('40{"sid":"mock-ws-sid"}');
      if (text.includes('"cts:request:initial:state"')) {
        ws.send(
          `42["stc:obs:state",${JSON.stringify({ connected: true, streaming: false, recording: false, commandedState: { streaming: false, recording: false } })}]`,
        );
        ws.send(
          `42["stc:session:manifest:updated",${JSON.stringify({ manifest: {}, interpolatedStreamTitle: "", interpolatedDescription: "", manifestReady: false })}]`,
        );
        ws.send(`42["stc:relay:state",${JSON.stringify({ running: false, obsConnected: false })}]`);
        ws.send(`42["stc:platform:readiness",${JSON.stringify({ platforms: [] })}]`);
        ws.send(`42["stc:camera:state",${JSON.stringify({ cameras: [], ndiAvailable: false })}]`);
        ws.send(`42["stc:mixer:state",${JSON.stringify(initial)}]`);
        return;
      }
      const setMatch = text.match(/^\d+\["cts:mixer:set",(.*)\]$/);
      if (setMatch) {
        lastSet = JSON.parse(setMatch[1]!);
        // Like MixerService: any manual change clears the active preset, broadcast to every client.
        if (active !== null) {
          active = null;
          ws.send(`42["stc:mixer:state:update",${JSON.stringify({ ...initial[0], activePresetId: null })}]`);
        }
      }
      const presetMatch = text.match(/^\d+\["cts:mixer:preset:activate",(.*)\]$/);
      if (presetMatch) {
        lastPresetActivate = JSON.parse(presetMatch[1]!);
        // The backend applies + verifies, then acks the requesting socket; mimic
        // a successful ack so the button leaves its loading state and toasts.
        const { mixerId, presetId } = lastPresetActivate as { mixerId: string; presetId: string };
        // Like MixerService: a confirmed preset becomes active (state broadcast), then the requester gets the ack.
        active = presetId;
        ws.send(`42["stc:mixer:state:update",${JSON.stringify({ ...initial[0], activePresetId: presetId })}]`);
        ws.send(`42["stc:mixer:preset:result",${JSON.stringify({ mixerId, presetId, ok: true })}]`);
      }
    });
  });

  return { lastSet: () => lastSet, lastPresetActivate: () => lastPresetActivate };
}

async function setupDashboard(page: Page, colSpan = 7, rowSpan = 5): Promise<void> {
  await page.route("**/api/dashboards", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "default", name: "Main", description: "" }]) });
  });
  await page.route("**/api/dashboards/*/layout", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        version: 1,
        cells: [{ widgetId: "soundboard", title: "Sound Board", col: 0, row: 0, colSpan, rowSpan, roleMinimum: "AvVolunteer" }],
      }),
    });
  });
}

async function loginAndNavigate(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("volunteer");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.locator("[data-testid='soundboard-widget']")).toBeVisible({ timeout: 15000 });
}

test.describe("Sound Board widget", () => {
  test("renders channel strips with names and a green Controls indicator", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page);
    await loginAndNavigate(page);

    await expect(page.getByTestId("soundboard-channel-name-1")).toContainText("Vocals");
    await expect(page.getByTestId("soundboard-channel-name-2")).toContainText("Guitar");
    await expect(page.getByTestId("soundboard-widget")).toHaveAttribute("data-status", "online");
    // Controls indicator green (healthy) on fresh state.
    await expect(page.locator("[data-testid='connection-indicators'] [data-status='healthy']").first()).toBeVisible();
  });

  test("mute status reflects the mixer-reported state (channel 2 muted → Audio: Off)", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page);
    await loginAndNavigate(page);

    await expect(page.getByTestId("mixer-mute-status-1")).toContainText("Audio: On");
    await expect(page.getByTestId("mixer-mute-status-2")).toContainText("Audio: Off");
  });

  test("toggling mute emits cts:mixer:set and optimistically shows the commanded state", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    const socket = await setupSocket(page);
    await loginAndNavigate(page);

    await page.getByTestId("mixer-mute-button-1").click();
    // Optimistic: shows the commanded "Audio: Off" immediately (channel 1 starts unmuted).
    await expect(page.getByTestId("mixer-mute-status-1")).toContainText("Audio: Off");
    await expect.poll(() => socket.lastSet()).toMatchObject({ mixerId: "mix1", channel: 1, muted: true });
  });

  test("activating a preset emits cts:mixer:preset:activate and toasts after the backend ack", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    const socket = await setupSocket(page);
    await loginAndNavigate(page);

    await page.getByTestId("mixer-preset-button-p1").click();
    // The CTS activate was emitted…
    await expect.poll(() => socket.lastPresetActivate()).toMatchObject({ mixerId: "mix1", presetId: "p1" });
    // …and the success toast appears only after the backend ack (mock replies ok).
    await expect(page.getByText("Applied: Singers")).toBeVisible();
  });

  test("the applied preset stays highlighted until a manual change clears it", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page);
    await loginAndNavigate(page);

    const preset = page.getByTestId("mixer-preset-button-p1");
    await expect(preset).toHaveAttribute("data-state", "idle");
    await preset.click();
    await expect(page.getByText("Applied: Singers")).toBeVisible();
    await expect(preset).toHaveAttribute("data-state", "active");
    // Same look as the camera's active preset: the primary color on the border and the label.
    const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim());
    const toRgb = (hex: string): string => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
    await expect(preset).toHaveCSS("border-color", toRgb(primary));
    await expect(preset).toHaveCSS("color", toRgb(primary));

    await page.getByTestId("mixer-mute-button-1").click();
    await expect(preset).toHaveAttribute("data-state", "idle");
  });

  test("Adjust Gain opens the gain popover (AvPowerUser+)", async ({ page }) => {
    await routeAuthLogin(page, powerUserLogin);
    await routeAuthCheck(page, powerUserLogin);
    await setupDashboard(page);
    await setupSocket(page);
    await loginAndNavigate(page);

    await page.getByTestId("mixer-adjust-gain-button-1").click();
    // The IonPopover renders a gain-value readout and a slider.
    await expect(page.getByTestId("mixer-gain-slider").first()).toBeVisible();
    await expect(page.getByTestId("mixer-gain-slider").first()).toBeVisible();
  });

  test("Adjust Gain button is hidden for AvVolunteer (AvPowerUser+ gate)", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page);
    await loginAndNavigate(page);

    await expect(page.getByTestId("mixer-adjust-gain-button-1")).toHaveCount(0);
  });

  test("shows the offline scrim and a red Controls indicator when the mixer is disconnected", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page, [mixerState({ connected: false })]);
    await loginAndNavigate(page);

    await expect(page.getByTestId("widget-error-overlay")).toBeVisible();
    await expect(page.getByTestId("soundboard-widget")).toHaveAttribute("data-status", "offline");
    await expect(page.locator("[data-testid='connection-indicators'] [data-status='unhealthy']").first()).toBeVisible();
  });

  test("hides gain controls when gain-control is disabled (capability gating)", async ({ page }) => {
    await routeAuthLogin(page, volunteerLogin);
    await routeAuthCheck(page, volunteerLogin);
    await setupDashboard(page);
    await setupSocket(page, [mixerState({ capabilities: { features: ["channel-metering"], gainRange: { minDb: -12, maxDb: 60 } } })]);
    await loginAndNavigate(page);

    await expect(page.getByTestId("mixer-adjust-gain-button-1")).toHaveCount(0);
    // Fader + mute remain (core controls).
    await expect(page.getByTestId("mixer-vertical-fader-1")).toBeVisible();
    await expect(page.getByTestId("mixer-mute-button-1")).toBeVisible();
  });
});

test.describe("Sound Board widget: channels per grid column (Req 5.6, 13)", () => {
  /** Opens a dashboard with a sound board `columns` wide and 10 channels, as a power user (the Gain button makes strips widest). */
  async function openSoundBoard(page: Page, columns: number, viewport: { width: number; height: number }): Promise<void> {
    await page.setViewportSize(viewport);
    await routeAuthLogin(page, powerUserLogin);
    await routeAuthCheck(page, powerUserLogin);
    await setupDashboard(page, columns, 5);
    await setupSocket(page, [manyChannelsState(10)]);
    await loginAndNavigate(page);
    await expect(page.getByTestId("soundboard-channel-strip-1")).toBeVisible();
  }

  /** The widest any part of a strip reaches past that strip's own edges, in rem. Zero or less means nothing spills out. */
  async function worstSpillRem(page: Page): Promise<number> {
    return page.evaluate(() => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      let worst = -Infinity;
      for (const strip of Array.from(document.querySelectorAll<HTMLElement>(".soundboard-channel-strip"))) {
        const box = strip.getBoundingClientRect();
        for (const element of Array.from(strip.querySelectorAll<HTMLElement>("*"))) {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0) continue;
          worst = Math.max(worst, rect.right - box.right, box.left - rect.left);
        }
      }
      return worst / rem;
    });
  }

  const stripCount = (page: Page): Promise<number> => page.locator(".soundboard-channel-strip").count();

  for (const columns of [3, 4, 5, 7]) {
    test(`a ${columns}-column widget has ${columns} slots: ${columns - 1} channels and the pager`, async ({ page }) => {
      await openSoundBoard(page, columns, { width: 1920, height: 1080 });
      expect(await stripCount(page)).toBe(columns - 1);
      await expect(page.getByTestId("mixer-pagination")).toBeVisible();
    });
  }

  for (const columns of [4, 5, 7]) {
    test(`on a scaled-down screen (1200x650) nothing in a strip spills outside its column in a ${columns}-column widget`, async ({ page }) => {
      await openSoundBoard(page, columns, { width: 1200, height: 650 });
      expect(await worstSpillRem(page)).toBeLessThanOrEqual(0.05);
      expect(await stripCount(page)).toBe(columns - 1);
    });
  }

  test("when a strip needs more than a column, it takes more room and the pages re-flow", async ({ page }) => {
    // Simulates what Ionic/MUI pixel sizes do on a scaled-down screen: every strip needs 9rem, more than a 5-column widget gives per column.
    await openSoundBoard(page, 5, { width: 1300, height: 700 });
    expect(await stripCount(page)).toBe(4);
    await page.addStyleTag({ content: ".soundboard-fader-meter-row { min-width: 9rem; }" });
    // The widget re-measures its strips whenever its width changes; a shorter window scales the dashboard down, which changes it.
    await page.setViewportSize({ width: 1300, height: 650 });
    // 5 columns would be 4 channels + pager. At 9rem per strip fewer fit.
    await expect.poll(() => stripCount(page)).toBeLessThan(4);
    expect(await worstSpillRem(page)).toBeLessThanOrEqual(0.05);
    // Every channel is still reachable: the pager's range label counts the new, smaller pages.
    await expect(page.getByTestId("mixer-pagination-next")).toContainText("of 10");
  });
});
