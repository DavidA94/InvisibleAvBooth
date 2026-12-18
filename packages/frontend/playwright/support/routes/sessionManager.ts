import type { Page, WebSocketRoute } from "@playwright/test";
import type { SessionManagerCommand, SessionManagerResult, SessionManagerState, SessionSummary } from "@invisible-av-booth/shared";
import { obsStateDefault } from "../../fixtures/payloads/obs";
import { sessionManagerStateDefault } from "../../fixtures/payloads/sessionManager";

/**
 * A small fake of the Session Manager backend for Playwright, shared by every page attached to it, so a two-tablet
 * test sees the same sessions on both pages. It follows the real ordering: a command that changes state broadcasts
 * `stc:session-manager:state` to every connection BEFORE acknowledging the sender (backend SessionManagerModule).
 * The Live rule is a flag the test sets; the real rule is covered by unit and backend integration tests.
 */
export interface FakeSessionServer {
  attach: (page: Page) => Promise<void>;
  commands: () => SessionManagerCommand[];
  state: () => SessionManagerState;
  setLive: (code: "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | null) => void;
  /** Broadcast any server event to every attached page (e.g. platform or OBS state). */
  push: (event: string, payload: unknown) => void;
}

const CAMERA_STATE = {
  cameras: [
    {
      cameraId: "cam1",
      label: "Main Camera",
      connected: true,
      viscaConnected: true,
      position: { pan: 0, tilt: 0, zoom: 0, focus: 0 },
      autoFocus: true,
      aiTracking: false,
      aiTilt: false,
      aiZoom: false,
      activePresetId: null,
      features: ["pan", "tilt", "zoom"],
      capabilities: { tapToCenter: true },
      presets: [],
    },
  ],
  ndiAvailable: false,
};

let idCounter = 0;

export function createFakeSessionServer(initial: SessionManagerState = sessionManagerStateDefault()): FakeSessionServer {
  let state: SessionManagerState = structuredClone(initial);
  let live: "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | null = null;
  const received: SessionManagerCommand[] = [];
  const connections: WebSocketRoute[] = [];

  const broadcast = (event: string, payload: unknown): void => {
    for (const connection of connections) {
      try {
        connection.send(`42["${event}",${JSON.stringify(payload)}]`);
      } catch {
        /* page closed */
      }
    }
  };

  const emptySession = (): SessionSummary => ({ id: `s-new-${++idCounter}`, speaker: "", title: "", lowerThirdCount: 0, hasData: false });
  const nameOf = (summary: SessionSummary | undefined): string => summary?.speaker || "New Session";

  const handle = (command: SessionManagerCommand): SessionManagerResult => {
    const index = "sessionId" in command ? state.sessions.findIndex((session) => session.id === command.sessionId) : -1;
    if ((command.type === "select" || command.type === "delete") && index === -1) return { success: false, code: "SESSION_NOT_FOUND" };
    if (command.type === "select" && command.sessionId === state.selectedId) return { success: true, outcome: { kind: "already-selected" } };
    const touchesSelected = command.type !== "delete" || command.sessionId === state.selectedId;
    if (live && touchesSelected) return { success: false, code: live };

    switch (command.type) {
      case "select":
        state = { ...state, selectedId: command.sessionId };
        return { success: true, outcome: { kind: "selected", displayName: nameOf(state.sessions[index]) } };
      case "create": {
        if (state.sessions.length >= state.maxSessions) return { success: false, code: "SESSION_LIMIT_REACHED" };
        const session = emptySession();
        state = { ...state, sessions: [...state.sessions, session], selectedId: session.id };
        return { success: true, outcome: { kind: "created" } };
      }
      case "delete": {
        const remaining = state.sessions.filter((session) => session.id !== command.sessionId);
        if (command.sessionId !== state.selectedId) {
          state = { ...state, sessions: remaining };
          return { success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } };
        }
        const neighbor = remaining[Math.min(index, remaining.length - 1)];
        if (!neighbor) {
          const session = emptySession();
          state = { ...state, sessions: [session], selectedId: session.id };
          return { success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "new" } };
        }
        state = { ...state, sessions: remaining, selectedId: neighbor.id };
        return { success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor", displayName: nameOf(neighbor) } };
      }
      case "delete-all": {
        if (state.sessions.length === 1 && !state.sessions[0]!.hasData) return { success: true, outcome: { kind: "nothing-to-clear" } };
        const session = emptySession();
        state = { ...state, sessions: [session], selectedId: session.id };
        return { success: true, outcome: { kind: "deleted-all" } };
      }
    }
  };

  return {
    commands: () => received,
    state: () => state,
    setLive: (code) => {
      live = code;
    },
    push: broadcast,
    attach: async (page) => {
      await page.routeWebSocket("**/socket.io/*", (ws) => {
        connections.push(ws);
        ws.send('0{"sid":"mock-ws-sid","upgrades":[],"pingInterval":25000,"pingTimeout":60000}');
        ws.onMessage((message) => {
          const text = typeof message === "string" ? message : "";
          if (text === "2") return void ws.send("3");
          if (text === "40") return void ws.send('40{"sid":"mock-ws-sid"}');

          if (text.includes('"cts:request:initial:state"')) {
            ws.send(`42["stc:obs:state",${JSON.stringify(obsStateDefault())}]`);
            ws.send(
              `42["stc:session:manifest:updated",${JSON.stringify({ manifest: {}, interpolatedStreamTitle: "", interpolatedDescription: "", manifestReady: true })}]`,
            );
            ws.send(`42["stc:relay:state",${JSON.stringify({ running: false, obsConnected: false })}]`);
            ws.send(`42["stc:platform:readiness",${JSON.stringify({ platforms: [] })}]`);
            ws.send(`42["stc:camera:state",${JSON.stringify(CAMERA_STATE)}]`);
            ws.send(`42["stc:session-manager:state",${JSON.stringify(state)}]`);
            return;
          }

          // Socket.io: "42<ackId>[event, payload]" expects an ack, answered as "43<ackId>[result]".
          const match = text.match(/^42(\d+)\["cts:session-manager:command",(.*)\]$/);
          if (match) {
            const command = JSON.parse(match[2]!) as SessionManagerCommand;
            received.push(command);
            const before = JSON.stringify(state);
            const result = handle(command);
            if (JSON.stringify(state) !== before) broadcast("stc:session-manager:state", state);
            ws.send(`43${match[1]}[${JSON.stringify(result)}]`);
          }
        });
      });
    },
  };
}

/** A dashboard with the OBS widget (Clear All lives in its metadata modal), the Session Manager and the camera. */
export async function routeSessionManagerDashboard(
  page: Page,
  sessionManagerSpan: { colSpan: number; rowSpan: number } = { colSpan: 3, rowSpan: 4 },
): Promise<void> {
  await page.route("**/api/dashboards", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id: "default", name: "Main", description: "" }]) }),
  );
  await page.route("**/api/dashboards/*/layout", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        version: 1,
        cells: [
          { widgetId: "session-manager", title: "Session Manager", col: 0, row: 0, ...sessionManagerSpan, roleMinimum: "AvVolunteer" },
          { widgetId: "obs", title: "OBS", col: 4, row: 0, colSpan: 3, rowSpan: 3, roleMinimum: "AvVolunteer" },
          { widgetId: "camera", title: "Camera", col: 7, row: 0, colSpan: 4, rowSpan: 3, roleMinimum: "AvVolunteer" },
        ],
      }),
    }),
  );
}
