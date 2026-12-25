import type { Page, WebSocketRoute } from "@playwright/test";
import { expect } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "./auth";
import { authLoginSuccess } from "../../fixtures/payloads/auth";
import { lowerThirdStatePayload } from "../../fixtures/payloads/lowerThird";
import { TEST_ID_LOGIN_PASSWORD, TEST_ID_LOGIN_SUBMIT, TEST_ID_LOGIN_USERNAME, TEST_ID_LOWER_THIRD_WIDGET } from "../../../src/constants/testIds";

/**
 * Shared Playwright route handlers for the Lower Thirds widget (testing steering: lift a mock once a second
 * file needs it). Mocks the dashboard layout and the Socket.io connection, records every
 * `cts:lower-third:command`, and lets a test push `stc:lower-third:state` mid-test.
 */

export interface LowerThirdSocketHandle {
  /** Every lower-third command the page sent, in order. */
  commands: () => unknown[];
  /** Push a full lower-third state to the page, as the backend would after any change. */
  sendLowerThirdState: (state: object) => void;
}

/** One Lower Thirds widget filling a 3x3 area, so its modals and popovers have room. */
export async function routeLowerThirdDashboard(page: Page): Promise<void> {
  await page.route("**/api/dashboards", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "default", name: "Main", description: "" }]) });
  });
  await page.route("**/api/dashboards/*/layout", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        version: 1,
        cells: [{ widgetId: "lower-thirds", title: "Lower Thirds", col: 0, row: 0, colSpan: 3, rowSpan: 3, roleMinimum: "AvVolunteer" }],
      }),
    });
  });
}

/**
 * Mock the Socket.io transport. Acks every lower-third command with success; pass `ackError` to reject
 * them all (the way the backend answers a step during a transition lock).
 */
export async function routeLowerThirdSocket(page: Page, initialState: object, options: { ackError?: string } = {}): Promise<LowerThirdSocketHandle> {
  const commands: unknown[] = [];
  const connections: WebSocketRoute[] = [];
  const ackBody = options.ackError === undefined ? '{"success":true}' : JSON.stringify({ success: false, error: options.ackError });
  await page.routeWebSocket("**/socket.io/*", (ws: WebSocketRoute) => {
    connections.push(ws);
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
        ws.send(
          `42["stc:obs:state",${JSON.stringify({ connected: true, streaming: false, recording: false, commandedState: { streaming: false, recording: false } })}]`,
        );
        ws.send(
          `42["stc:session:manifest:updated",${JSON.stringify({ manifest: {}, interpolatedStreamTitle: "", interpolatedDescription: "", manifestReady: false })}]`,
        );
        ws.send(`42["stc:relay:state",${JSON.stringify({ running: false, obsConnected: false })}]`);
        ws.send(`42["stc:platform:readiness",${JSON.stringify({ platforms: [] })}]`);
        ws.send(`42["stc:lower-third:state",${JSON.stringify(initialState)}]`);
        return;
      }
      // Socket.io packet "42<ackId>[event, payload]"; the ack reply must be an ACK packet "43<ackId>[result]".
      const match = text.match(/^42(\d*)\["cts:lower-third:command",(.*)\]$/);
      if (match) {
        commands.push(JSON.parse(match[2]!));
        ws.send(`43${match[1]}[${ackBody}]`);
      }
    });
  });
  return {
    commands: () => commands,
    sendLowerThirdState: (state) => {
      for (const ws of connections) {
        try {
          ws.send(`42["stc:lower-third:state",${JSON.stringify(state)}]`);
        } catch {
          /* connection already closed */
        }
      }
    },
  };
}

/** Log in as a volunteer through the real login form and wait for the Lower Thirds widget. */
export async function openLowerThirdWidget(
  page: Page,
  initialState: object = lowerThirdStatePayload(),
  options: { ackError?: string } = {},
): Promise<LowerThirdSocketHandle> {
  const volunteerLogin = authLoginSuccess({ role: "AvVolunteer" });
  await routeAuthLogin(page, volunteerLogin);
  await routeAuthCheck(page, volunteerLogin);
  await routeLowerThirdDashboard(page);
  const socket = await routeLowerThirdSocket(page, initialState, options);
  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("volunteer");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.getByTestId(TEST_ID_LOWER_THIRD_WIDGET)).toBeVisible({ timeout: 15000 });
  return socket;
}
