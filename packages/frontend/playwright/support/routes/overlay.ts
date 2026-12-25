import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * Shared Playwright route handlers for the OBS overlay page (`/overlay/lower-thirds`).
 *
 * The overlay is unauthenticated and talks to the `/overlay` Socket.io namespace (steering: Overlay
 * Namespace). This mocks that namespace so a test can push `sto:lower-third:*` events and watch what the
 * real overlay renders and animates in a real browser. Layout-dependent behavior (line wrapping, heights,
 * animation positions) cannot be checked in jsdom.
 */

export type OverlaySender = (event: string, payload: unknown) => void;

export async function openOverlay(page: Page): Promise<OverlaySender> {
  let connection: WebSocketRoute | null = null;
  await page.routeWebSocket("**/socket.io/*", (ws: WebSocketRoute) => {
    connection = ws;
    ws.send('0{"sid":"s","upgrades":[],"pingInterval":25000,"pingTimeout":60000}');
    ws.onMessage((message) => {
      const text = typeof message === "string" ? message : "";
      if (text === "2") ws.send("3");
      // Namespace connect ("40/overlay,"): accept it so the page starts listening for display commands.
      else if (text.startsWith("40")) ws.send('40/overlay,{"sid":"overlay"}');
    });
  });
  // The overlay posts its own logs; swallow them so the test server is not needed.
  await page.route("**/api/overlay/logs", (route) => route.fulfill({ status: 204, body: "" }));
  await page.goto("/overlay/lower-thirds");
  // The page is ready once it has connected and built its plate.
  await page.waitForSelector(".aspect-ratio-jail", { state: "attached" });
  await page.waitForTimeout(800);
  return (event, payload) => {
    if (!connection) throw new Error("overlay socket not connected");
    connection.send(`42/overlay,${JSON.stringify([event, payload])}`);
  };
}
