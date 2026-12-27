import { Buffer } from "node:buffer";
import type { Page, WebSocketRoute } from "@playwright/test";
import { expect } from "@playwright/test";
import { routeAuthLogin, routeAuthCheck } from "./auth";
import { authLoginSuccess } from "../../fixtures/payloads/auth";
import { cameraStatePayload, PREVIEW_FRAME_JPEG_BASE64 } from "../../fixtures/payloads/camera";
import type { CameraState } from "@invisible-av-booth/shared";
import { TEST_ID_LOGIN_PASSWORD, TEST_ID_LOGIN_SUBMIT, TEST_ID_LOGIN_USERNAME, TEST_ID_CAMERA_WIDGET } from "../../../src/constants/testIds";

/**
 * Shared Playwright route handlers for the Camera widget: the dashboard layout (how big the widget is), the
 * Socket.io connection with camera state, and the preview WebSocket that serves frames, so the widget lays out
 * with a real picture. Records the camera commands the page sends.
 */

export interface CameraSocketHandle {
  /** Every `cts:camera:*` event the page emitted, as [eventName, payload]. */
  commands: () => Array<[string, unknown]>;
}

export interface OpenCameraWidgetOptions {
  /** Grid cells the widget occupies. */
  colSpan: number;
  rowSpan: number;
  cameras?: CameraState[];
  role?: "AvVolunteer" | "AvPowerUser" | "ADMIN";
}

/** Log in as the given role and wait for the camera widget, sized to colSpan x rowSpan cells. */
export async function openCameraWidget(page: Page, options: OpenCameraWidgetOptions): Promise<CameraSocketHandle> {
  const { colSpan, rowSpan, cameras = [cameraStatePayload()], role = "AvPowerUser" } = options;
  const login = authLoginSuccess({ role });
  await routeAuthLogin(page, login);
  await routeAuthCheck(page, login);
  await page.route("**/api/dashboards", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "default", name: "Main", description: "" }]) }),
  );
  await page.route("**/api/dashboards/*/layout", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ version: 1, cells: [{ widgetId: "camera", title: "Camera", col: 0, row: 0, colSpan, rowSpan, roleMinimum: "AvVolunteer" }] }),
    }),
  );

  // Preview frames: one every 100 ms, like the backend. Without frames the widget would show "Connecting…" and no picture.
  const frame = Buffer.from(PREVIEW_FRAME_JPEG_BASE64, "base64");
  await page.routeWebSocket("**/preview/camera/*", (ws: WebSocketRoute) => {
    const timer = setInterval(() => {
      try {
        ws.send(frame);
      } catch {
        clearInterval(timer);
      }
    }, 100);
  });

  const commands: Array<[string, unknown]> = [];
  await page.routeWebSocket("**/socket.io/*", (ws: WebSocketRoute) => {
    ws.send('0{"sid":"mock","upgrades":[],"pingInterval":25000,"pingTimeout":60000}');
    ws.onMessage((message) => {
      const text = typeof message === "string" ? message : "";
      if (text === "2") ws.send("3");
      else if (text === "40") ws.send('40{"sid":"mock"}');
      else if (text.includes('"cts:request:initial:state"')) {
        ws.send(
          `42["stc:obs:state",${JSON.stringify({ connected: true, streaming: false, recording: false, commandedState: { streaming: false, recording: false } })}]`,
        );
        ws.send(
          `42["stc:session:manifest:updated",${JSON.stringify({ manifest: {}, interpolatedStreamTitle: "", interpolatedDescription: "", manifestReady: false })}]`,
        );
        ws.send(`42["stc:relay:state",${JSON.stringify({ running: false, obsConnected: false })}]`);
        ws.send(`42["stc:platform:readiness",${JSON.stringify({ platforms: [] })}]`);
        ws.send(`42["stc:camera:state",${JSON.stringify({ cameras, ndiAvailable: true })}]`);
        return;
      }
      const match = text.match(/^42(\d*)\["(cts:camera:[^"]+)",(.*)\]$/);
      if (match) {
        commands.push([match[2]!, JSON.parse(match[3]!)]);
        if (match[1]) ws.send(`43${match[1]}[{"success":true}]`);
      }
    });
  });

  await page.goto("/login");
  await page.getByTestId(TEST_ID_LOGIN_USERNAME).locator("input").fill("volunteer");
  await page.getByTestId(TEST_ID_LOGIN_PASSWORD).locator("input").fill("password");
  await page.getByTestId(TEST_ID_LOGIN_SUBMIT).click();
  await expect(page.getByTestId(TEST_ID_CAMERA_WIDGET)).toBeVisible({ timeout: 15000 });
  // Wait for a frame to arrive so the preview is a real picture, then let the layout settle.
  await page.waitForTimeout(900);
  return { commands: () => commands };
}
