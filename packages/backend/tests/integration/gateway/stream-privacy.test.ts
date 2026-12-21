/**
 * Stream privacy data flow, end to end: admin default → readiness payload (dropdown prefill) →
 * start command → the privacy the platform API is called with → readiness while live → after stop.
 *
 * Why this file exists: on 2026-12-20 a volunteer picked "Public" in Manage Streams and the YouTube
 * broadcast was created "Unlisted". The dropdown never reached the backend, and the backend silently
 * used the stored admin default. The rules these tests pin down:
 *   - The admin default only prefills the dropdown. It is never used to create a broadcast.
 *   - YouTube and Facebook profiles must receive an explicit, valid privacy on every start.
 *   - Facebook Pages have no privacy choice (always public) and must not receive one.
 *   - Only ADMIN / AvPowerUser may send a value other than the prefill.
 *
 * The admin default in each test is deliberately different from the value chosen, so any leak of
 * the default into a broadcast fails the test.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { io as ioClient } from "socket.io-client";
import type { Socket as ClientSocket } from "socket.io-client";
import { buildTestServer, resetServer, destroyServer, loginAs, loginAsAdmin } from "../harness.js";
import type { TestServer } from "../harness.js";
import type { FakePlatformClient } from "../fakes.js";
import { CTS_PLATFORM_COMMAND, CTS_REQUEST_INITIAL_STATE, STC_PLATFORM_READINESS } from "@invisible-av-booth/shared";

interface ReadinessEntry {
  platformType: string;
  privacyRequired: boolean;
  privacy?: string;
}

interface CommandAck {
  success: boolean;
  error?: string;
}

let s: TestServer;
let adminCookie: string;
const clients: ClientSocket[] = [];

function setupObsMock(): void {
  s.fakeObs.call.mockImplementation((method: string) => {
    if (method === "GetStreamStatus" || method === "GetRecordStatus") return Promise.resolve({ outputActive: false });
    if (method === "StartStream") {
      // OBS connects to the relay shortly after StartStream
      setTimeout(() => s.fakeNms.simulatePublish(), 10);
      return Promise.resolve({});
    }
    if (method === "GetStreamServiceSettings") return Promise.resolve({ streamServiceSettings: { server: "rtmp://localhost:1935/live" } });
    return Promise.resolve({});
  });
}

function tokenFrom(cookie: string): string {
  return cookie.match(/token=([^;]+)/)?.[1] ?? "";
}

/** Connects a tablet and records every readiness payload it receives. */
async function connectTablet(cookie: string): Promise<{ socket: ClientSocket; readiness: ReadinessEntry[][] }> {
  const readiness: ReadinessEntry[][] = [];
  const socket = ioClient(`http://localhost:${s.port}`, { auth: { token: tokenFrom(cookie) } });
  clients.push(socket);
  socket.on(STC_PLATFORM_READINESS, (payload: { platforms: ReadinessEntry[] }) => readiness.push(payload.platforms));
  await new Promise<void>((resolve, reject) => {
    socket.on("connect", () => resolve());
    socket.on("connect_error", reject);
  });
  return { socket, readiness };
}

async function requestInitialState(tablet: { socket: ClientSocket; readiness: ReadinessEntry[][] }): Promise<ReadinessEntry[]> {
  const before = tablet.readiness.length;
  tablet.socket.emit(CTS_REQUEST_INITIAL_STATE);
  await waitFor(() => tablet.readiness.length > before);
  return tablet.readiness.at(-1)!;
}

function send(socket: ClientSocket, command: Record<string, unknown>): Promise<CommandAck> {
  return new Promise((resolve) => socket.emit(CTS_PLATFORM_COMMAND, command, resolve));
}

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function broadcastPrivacies(client: FakePlatformClient): unknown[] {
  return client.calls.filter((c) => c.method === "createBroadcast").map((c) => c.args[2]);
}

function entryFor(platforms: ReadinessEntry[] | undefined, platformType: string): ReadinessEntry | undefined {
  return platforms?.find((p) => p.platformType === platformType);
}

/** Configures platforms through the real admin API, exactly as the admin pages do. */
async function configureYouTube(defaultPrivacy: string): Promise<void> {
  const res = await s.agent
    .put("/api/admin/platforms/youtube")
    .set("Cookie", adminCookie)
    .send({ enabled: true, label: "YouTube", accessToken: "tok", metadata: { privacy: defaultPrivacy } });
  expect(res.status).toBe(200);
}

async function configureFacebook(metadata: Record<string, unknown>): Promise<void> {
  const res = await s.agent
    .put("/api/admin/platforms/facebook")
    .set("Cookie", adminCookie)
    .send({ enabled: true, label: "Facebook", accessToken: "tok", metadata });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  s = await buildTestServer();
  s.ctx.database
    .prepare(
      "INSERT INTO device_connections (id, deviceType, label, host, port, encryptedPassword, metadata, features, enabled, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run("obs-1", "obs", "Main OBS", "localhost", 4455, null, "{}", "{}", 1, new Date().toISOString());
  setupObsMock();
  await s.ctx.obsService.connect();
});

afterAll(() => destroyServer(s));

beforeEach(async () => {
  resetServer(s);
  s.ctx.platformService.reloadPlatforms();
  s.fakeObs.call.mockClear();
  setupObsMock();
  s.fakeNms.simulateUnpublish();
  adminCookie = await loginAsAdmin(s.agent, s.ctx.authService);
});

afterEach(async () => {
  while (clients.length) clients.pop()!.close();
  const live = [...s.ctx.platformService.getPlatformStates().values()].some((state) => state.status !== "idle" && state.status !== "error");
  if (live) await s.ctx.platformService.stopAll();
});

describe("admin default → dropdown prefill", () => {
  it("a tablet receives the stored default as the prefill, and that privacy is required", async () => {
    await configureYouTube("unlisted");
    const tablet = await connectTablet(adminCookie);

    expect(entryFor(await requestInitialState(tablet), "youtube")).toMatchObject({ privacyRequired: true, privacy: "unlisted" });
  });

  it("saving a new default reaches connected tablets without a restart", async () => {
    await configureYouTube("unlisted");
    const tablet = await connectTablet(adminCookie);
    await requestInitialState(tablet);

    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", adminCookie).send({ privacy: "private" });
    expect(res.status).toBe(200);

    await waitFor(() => entryFor(tablet.readiness.at(-1), "youtube")?.privacy === "private");
  });

  it("rejects a default that belongs to a different platform", async () => {
    await configureYouTube("unlisted");
    const res = await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", adminCookie).send({ privacy: "EVERYONE" });
    expect(res.status).toBe(400);
  });
});

describe("the chosen privacy is what the platform receives", () => {
  it("startAll creates the YouTube broadcast with the chosen value, not the stored default", async () => {
    await configureYouTube("unlisted");
    const { socket } = await connectTablet(adminCookie);

    expect(await send(socket, { type: "startAll", privacyByPlatform: { youtube: "public" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["public"]);
  });

  it("startPlatform creates the YouTube broadcast with the chosen value, not the stored default", async () => {
    await configureYouTube("unlisted");
    const { socket } = await connectTablet(adminCookie);

    expect(await send(socket, { type: "startPlatform", platformType: "youtube", privacy: "private" })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["private"]);
  });

  it("changing the stored default does not change what a start sends", async () => {
    await configureYouTube("unlisted");
    await s.agent.patch("/api/platforms/youtube/settings").set("Cookie", adminCookie).send({ privacy: "public" });
    const { socket } = await connectTablet(adminCookie);

    await send(socket, { type: "startAll", privacyByPlatform: { youtube: "private" } });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["private"]);
  });

  it("a Facebook profile receives the chosen value", async () => {
    await configureFacebook({ targetType: "user", userId: "me", privacy: "SELF" });
    const { socket } = await connectTablet(adminCookie);

    expect(await send(socket, { type: "startAll", privacyByPlatform: { facebook: "EVERYONE" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakeFacebookClient)).toEqual(["EVERYONE"]);
  });

  it("YouTube and a Facebook Page start together: YouTube gets its choice, the Page gets none", async () => {
    await configureYouTube("unlisted");
    await configureFacebook({ targetType: "page", pageId: "pg-1", pageName: "Church" });
    const tablet = await connectTablet(adminCookie);

    expect(entryFor(await requestInitialState(tablet), "facebook")).toEqual(expect.objectContaining({ privacyRequired: false }));
    expect(entryFor(tablet.readiness.at(-1), "facebook")).not.toHaveProperty("privacy");

    expect(await send(tablet.socket, { type: "startAll", privacyByPlatform: { youtube: "public" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["public"]);
    expect(broadcastPrivacies(s.fakeFacebookClient)).toEqual([undefined]);
  });
});

describe("a start without a valid choice is refused before anything goes live", () => {
  it.each`
    description                           | command
    ${"startAll with no privacy"}         | ${{ type: "startAll" }}
    ${"startAll with an empty map"}       | ${{ type: "startAll", privacyByPlatform: {} }}
    ${"startAll with an empty string"}    | ${{ type: "startAll", privacyByPlatform: { youtube: "" } }}
    ${"startAll with a Facebook value"}   | ${{ type: "startAll", privacyByPlatform: { youtube: "EVERYONE" } }}
    ${"startPlatform with no privacy"}    | ${{ type: "startPlatform", platformType: "youtube" }}
    ${"startPlatform with a bogus value"} | ${{ type: "startPlatform", platformType: "youtube", privacy: "everyone" }}
  `("YouTube: $description", async ({ command }) => {
    await configureYouTube("unlisted");
    const { socket } = await connectTablet(adminCookie);

    const ack = await send(socket, command);

    expect(ack.success).toBe(false);
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual([]);
    expect(s.ctx.platformService.getPlatformStates().get("youtube")?.status).toBe("idle");
  });

  it("a Facebook profile with no privacy is refused", async () => {
    await configureFacebook({ targetType: "user", userId: "me", privacy: "SELF" });
    const { socket } = await connectTablet(adminCookie);

    const ack = await send(socket, { type: "startAll" });

    expect(ack).toEqual({ success: false, error: "Choose a privacy setting to start Facebook" });
    expect(broadcastPrivacies(s.fakeFacebookClient)).toEqual([]);
  });

  it("a Facebook Page sent a privacy is refused rather than silently ignoring it", async () => {
    await configureFacebook({ targetType: "page", pageId: "pg-1" });
    const { socket } = await connectTablet(adminCookie);

    const ack = await send(socket, { type: "startPlatform", platformType: "facebook", privacy: "SELF" });

    expect(ack.success).toBe(false);
    expect(broadcastPrivacies(s.fakeFacebookClient)).toEqual([]);
  });

  it("one missing choice in startAll starts nothing, not even the platform that had one", async () => {
    await configureYouTube("unlisted");
    await configureFacebook({ targetType: "user", userId: "me", privacy: "SELF" });
    const { socket } = await connectTablet(adminCookie);

    const ack = await send(socket, { type: "startAll", privacyByPlatform: { youtube: "public" } });

    expect(ack.success).toBe(false);
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual([]);
    expect(broadcastPrivacies(s.fakeFacebookClient)).toEqual([]);
  });
});

describe("the choice is for one stream only", () => {
  it("while live, tablets see the privacy on air; after stop, they see the default again", async () => {
    await configureYouTube("unlisted");
    const tablet = await connectTablet(adminCookie);
    await requestInitialState(tablet);

    await send(tablet.socket, { type: "startAll", privacyByPlatform: { youtube: "public" } });
    await waitFor(() => entryFor(tablet.readiness.at(-1), "youtube")?.privacy === "public");

    await send(tablet.socket, { type: "stopAll" });
    await waitFor(() => entryFor(tablet.readiness.at(-1), "youtube")?.privacy === "unlisted");
  });

  it("the next start must choose again; the previous choice is not reused", async () => {
    await configureYouTube("unlisted");
    const { socket } = await connectTablet(adminCookie);

    await send(socket, { type: "startAll", privacyByPlatform: { youtube: "public" } });
    await send(socket, { type: "stopAll" });

    expect((await send(socket, { type: "startAll" })).success).toBe(false);
    expect(await send(socket, { type: "startAll", privacyByPlatform: { youtube: "private" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["public", "private"]);
  });
});

describe("roles", () => {
  it("a volunteer starts with the prefilled value", async () => {
    await configureYouTube("unlisted");
    const volunteerCookie = await loginAs(s.agent, s.ctx.authService, "volunteer", "pass", "AvVolunteer");
    const { socket } = await connectTablet(volunteerCookie);

    expect(await send(socket, { type: "startAll", privacyByPlatform: { youtube: "unlisted" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["unlisted"]);
  });

  it("a volunteer cannot send a different value", async () => {
    await configureYouTube("unlisted");
    const volunteerCookie = await loginAs(s.agent, s.ctx.authService, "volunteer", "pass", "AvVolunteer");
    const { socket } = await connectTablet(volunteerCookie);

    const ack = await send(socket, { type: "startAll", privacyByPlatform: { youtube: "public" } });

    expect(ack).toEqual({ success: false, error: "Only an admin or power user can change stream privacy" });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual([]);
  });

  it("a power user can send a different value", async () => {
    await configureYouTube("unlisted");
    const powerCookie = await loginAs(s.agent, s.ctx.authService, "power", "pass", "AvPowerUser");
    const { socket } = await connectTablet(powerCookie);

    expect(await send(socket, { type: "startAll", privacyByPlatform: { youtube: "public" } })).toEqual({ success: true });
    expect(broadcastPrivacies(s.fakePlatformClient)).toEqual(["public"]);
  });
});
