/**
 * Shared live-protection rule (session-manager Req 14, design D11), end to end.
 *
 * Reset PTZ and Clear All both ask the single `getLiveActivity()` built in app.ts. These tests drive the real
 * StreamingPlatformService state through the socket API, so they prove the wiring (not just the pure rule, which has
 * its own unit tests in packages/shared).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { io as ioClient } from "socket.io-client";
import type { Socket as ClientSocket } from "socket.io-client";
import { CTS_CAMERA_PTZ_RESET, CTS_SESSION_MANIFEST_UPDATE } from "@invisible-av-booth/shared";
import { buildTestServer, destroyServer, loginAsAdmin } from "../harness.js";
import type { TestServer } from "../harness.js";
import type { PlatformStatus } from "../../../src/gateway/modules/platform/types.js";

let server: TestServer;
let socket: ClientSocket;

type Ack = { success: boolean; error?: string };

// Platforms are keyed by platform type. Transitions are validated, so walk a legal path to each target status.
const PLATFORM = "youtube";
const PATH_FROM_IDLE: Record<PlatformStatus, PlatformStatus[]> = {
  idle: [],
  starting: ["starting"],
  streaming: ["starting", "streaming"],
  stopping: ["starting", "streaming", "stopping"],
  no_source: ["starting", "streaming", "no_source"],
  recovering: ["starting", "streaming", "no_source", "recovering"],
  error: ["starting", "error"],
};

function setPlatformStatus(status: PlatformStatus): void {
  for (const step of PATH_FROM_IDLE[status]) server.ctx.platformService._transitionPlatform(PLATFORM, step);
  expect(server.ctx.platformService.getPlatformStates().get(PLATFORM)?.status).toBe(status);
}

/** Return the platform to idle from any status by a legal path. */
function resetPlatform(): void {
  const current = server.ctx.platformService.getPlatformStates().get(PLATFORM)?.status ?? "idle";
  const toIdle: Record<PlatformStatus, PlatformStatus[]> = {
    idle: [],
    starting: ["streaming", "stopping", "idle"],
    streaming: ["stopping", "idle"],
    stopping: ["idle"],
    no_source: ["error", "starting", "streaming", "stopping", "idle"],
    recovering: ["streaming", "stopping", "idle"],
    error: ["starting", "streaming", "stopping", "idle"],
  };
  for (const step of toIdle[current]) server.ctx.platformService._transitionPlatform(PLATFORM, step);
}

function emitWithAck(event: string, payload: unknown): Promise<Ack> {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

beforeAll(async () => {
  server = await buildTestServer({ seedPlatform: true });
  server.ctx.database.prepare("INSERT INTO device_connections (id, deviceType, label, host, port, metadata, features, createdAt) VALUES (?,?,?,?,?,?,?,?)").run(
    "cam-live",
    "camera-ptz",
    "LiveCam",
    "127.0.0.1",
    5500,
    JSON.stringify({
      ndiSourceName: "L",
      viscaEnabled: false,
      cameraModel: "generic",
      cameraFeatures: ["pan", "tilt"],
      fovWideAngle: 60,
      opticalZoomRatio: 20,
    }),
    "{}",
    new Date().toISOString(),
  );
  await server.ctx.cameraService.initialize();
  const cookie = await loginAsAdmin(server.agent, server.ctx.authService);
  const token = cookie.split("token=")[1]?.split(";")[0] ?? "";
  socket = ioClient(`http://localhost:${server.port}`, { transports: ["websocket"], auth: { token } });
  await new Promise<void>((resolve) => socket.on("connect", resolve));
});

afterEach(() => {
  resetPlatform();
});

afterAll(() => {
  socket.disconnect();
  destroyServer(server);
});

describe("shared live protection", () => {
  it.each<PlatformStatus>(["starting", "streaming", "recovering", "stopping", "no_source"])(
    "Clear All is refused while a platform is %s, even though OBS reports not streaming",
    async (status) => {
      setPlatformStatus(status);
      const result = await emitWithAck(CTS_SESSION_MANIFEST_UPDATE, {});
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/streaming or recording/);
    },
  );

  it.each<PlatformStatus>(["idle", "error"])("Clear All is allowed while the only platform is %s", async (status) => {
    setPlatformStatus(status);
    expect((await emitWithAck(CTS_SESSION_MANIFEST_UPDATE, {})).success).toBe(true);
  });

  it("Reset PTZ is refused by the same rule while a platform is starting, and passes the guard once idle", async () => {
    setPlatformStatus("starting");
    const blocked = await emitWithAck(CTS_CAMERA_PTZ_RESET, { cameraId: "cam-live" });
    expect(blocked.error).toMatch(/recording or streaming/);

    resetPlatform();
    const passed = await emitWithAck(CTS_CAMERA_PTZ_RESET, { cameraId: "cam-live" });
    // Past the live guard, the request reaches the (unconfigured) VISCA check.
    expect(passed.error).toMatch(/VISCA not configured/);
  });
});
