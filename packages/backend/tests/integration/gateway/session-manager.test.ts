/**
 * Session Manager end to end (session-manager spec, Task 14): socket command → SessionManagerModule →
 * SessionManagerService → live manifest and lower-third services → broadcasts, with the fake OBS and fake platforms.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { io as ioClient } from "socket.io-client";
import type { Socket } from "socket.io-client";
import {
  CTS_LOWER_THIRD_COMMAND,
  CTS_OBS_COMMAND,
  CTS_REQUEST_INITIAL_STATE,
  CTS_SESSION_MANAGER_COMMAND,
  CTS_SESSION_MANIFEST_UPDATE,
  STC_LOWER_THIRD_STATE,
  STC_SESSION_MANAGER_STATE,
  STC_SESSION_MANIFEST_UPDATED,
} from "@invisible-av-booth/shared";
import type {
  LowerThirdCommand,
  LowerThirdItem,
  LowerThirdState,
  SessionManagerCommand,
  SessionManagerResult,
  SessionManagerState,
} from "@invisible-av-booth/shared";
import { buildTestServer, resetServer, destroyServer, loginAsAdmin } from "../harness.js";
import type { TestServer } from "../harness.js";
import { eventBus } from "../../../src/eventBus/eventBus.js";
import { BUS_TEMPLATES_CHANGED } from "../../../src/eventBus/types.js";

let server: TestServer;
let token: string;
let defaultObsCall: ((...args: unknown[]) => unknown) | undefined;
const sockets: Socket[] = [];

beforeAll(async () => {
  server = await buildTestServer({ seedKjv: true, seedPlatform: true });
  defaultObsCall = server.fakeObs.call.getMockImplementation() as typeof defaultObsCall;
});
afterAll(() => destroyServer(server));
beforeEach(async () => {
  resetServer(server);
  const cookie = await loginAsAdmin(server.agent, server.ctx.authService);
  token = cookie.split("token=")[1]?.split(";")[0] ?? "";
});
afterEach(() => {
  while (sockets.length) sockets.pop()!.disconnect();
  resetPlatform();
});

// ── Helpers ───────────────────────────────────────────────────────────────────

async function connect(): Promise<Socket> {
  const socket = ioClient(`http://localhost:${server.port}`, { transports: ["websocket"], auth: { token } });
  sockets.push(socket);
  await new Promise<void>((resolve) => socket.on("connect", resolve));
  return socket;
}

function command(socket: Socket, payload: SessionManagerCommand): Promise<SessionManagerResult> {
  return new Promise((resolve) => socket.emit(CTS_SESSION_MANAGER_COMMAND, payload, resolve));
}

function lowerThird(socket: Socket, payload: LowerThirdCommand): Promise<{ success: boolean; itemId?: string; error?: string }> {
  return new Promise((resolve) => socket.emit(CTS_LOWER_THIRD_COMMAND, payload, resolve));
}

function updateManifest(socket: Socket, patch: Record<string, unknown>): Promise<{ success: boolean }> {
  return new Promise((resolve) => socket.emit(CTS_SESSION_MANIFEST_UPDATE, patch, resolve));
}

function nextEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

function state(): SessionManagerState {
  return server.ctx.sessionManagerService.getState();
}

function volunteerItems(): LowerThirdItem[] {
  return server.ctx.lowerThirdService.getLibrary().filter((item) => item.source === "volunteer");
}

function seedTemplate(id: string, type: string, formatString: string): void {
  server.ctx.database
    .prepare("INSERT INTO metadata_templates (id, name, category, formatString, roleMinimum, lowerThirdType, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, id, "lower_third", formatString, "AvVolunteer", type, new Date().toISOString());
  eventBus.emit(BUS_TEMPLATES_CHANGED, { action: "created", templateId: id });
}

// Platforms are keyed by type; transitions are validated, so walk legal paths.
function setPlatform(path: Array<"starting" | "streaming" | "stopping" | "no_source">): void {
  for (const step of path) server.ctx.platformService._transitionPlatform("youtube", step);
}
function resetPlatform(): void {
  const status = server.ctx.platformService.getPlatformStates().get("youtube")?.status;
  const toIdle: Record<string, Array<"starting" | "streaming" | "stopping" | "idle" | "error">> = {
    starting: ["streaming", "stopping", "idle"],
    streaming: ["stopping", "idle"],
    stopping: ["idle"],
    no_source: ["error", "starting", "streaming", "stopping", "idle"],
    error: ["starting", "streaming", "stopping", "idle"],
  };
  for (const step of toIdle[status ?? "idle"] ?? []) server.ctx.platformService._transitionPlatform("youtube", step);
}

/** Session A: speaker Ann + one Title lower third. Session B (selected): speaker Bob + a Title and a Scripture item. */
async function prepareTwoSessions(socket: Socket): Promise<{ a: string; b: string }> {
  await updateManifest(socket, { speaker: "Ann", title: "Grace" });
  await lowerThird(socket, { type: "add-to-library", input: { type: "Title", content: { title: "A1" } } });
  const a = state().selectedId;
  expect(await command(socket, { type: "create" })).toEqual({ success: true, outcome: { kind: "created" } });
  await updateManifest(socket, { speaker: "Bob" });
  await lowerThird(socket, { type: "add-to-library", input: { type: "Title", content: { title: "B1" } } });
  await lowerThird(socket, { type: "add-to-library", input: { type: "Scripture", content: { reference: { bookId: 1, chapter: 1, verse: 1 } } } });
  return { a, b: state().selectedId };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("Session Manager (integration)", () => {
  it("sends the session summary as initial state", async () => {
    const socket = await connect();
    const received = nextEvent<SessionManagerState>(socket, STC_SESSION_MANAGER_STATE);
    socket.emit(CTS_REQUEST_INITIAL_STATE);
    const initial = await received;
    expect(initial.sessions).toHaveLength(1);
    expect(initial.selectedId).toBe(initial.sessions[0]!.id);
    expect(initial.maxSessions).toBe(20);
  });

  it("round-trips every command through the socket", async () => {
    const socket = await connect();
    const { a, b } = await prepareTwoSessions(socket);

    expect(await command(socket, { type: "select", sessionId: a })).toEqual({ success: true, outcome: { kind: "selected", displayName: "Ann" } });
    expect(await command(socket, { type: "delete", sessionId: b })).toEqual({
      success: true,
      outcome: { kind: "deleted", wasSelected: false, replacement: "none" },
    });
    expect(await command(socket, { type: "delete-all" })).toEqual({ success: true, outcome: { kind: "deleted-all" } });
    expect(await command(socket, { type: "delete-all" })).toEqual({ success: true, outcome: { kind: "nothing-to-clear" } });
    expect(await command(socket, { type: "select", sessionId: "missing" })).toEqual({ success: false, code: "SESSION_NOT_FOUND" });
    expect(await command(socket, { type: "nope" } as never)).toEqual({ success: false, code: "INVALID_COMMAND" });
  });

  it("switching away and back restores the manifest and lower thirds exactly (drift check)", async () => {
    const socket = await connect();
    const { a, b } = await prepareTwoSessions(socket);

    // Every kind of mutation on session B: manifest update, add, edit, remove, activate (sets `used`).
    await updateManifest(socket, { title: "Hope", scripture: { bookId: 1, chapter: 1, verse: 2 } });
    const added = await lowerThird(socket, { type: "add-to-library", input: { type: "Title", content: { title: "B3" } } });
    const b1 = volunteerItems().find((item) => (item.content as { title?: string }).title === "B1")!;
    await lowerThird(socket, { type: "edit-library-item", itemId: b1.id, patch: { content: { title: "B1 edited" } } });
    await lowerThird(socket, { type: "remove-from-library", itemId: added.itemId! });
    await lowerThird(socket, { type: "activate", itemId: b1.id, skipAnimation: true });
    await lowerThird(socket, { type: "force-clear" });

    const manifestBefore = server.ctx.manifestService.get();
    const itemsBefore = structuredClone(volunteerItems());
    expect(itemsBefore.find((item) => item.id === b1.id)!.used).toBe(true);

    await command(socket, { type: "select", sessionId: a });
    expect(server.ctx.manifestService.get()).toEqual({ speaker: "Ann", title: "Grace" });
    expect(volunteerItems().map((item) => (item.content as { title: string }).title)).toEqual(["A1"]);

    await command(socket, { type: "select", sessionId: b });
    expect(server.ctx.manifestService.get()).toEqual(manifestBefore);
    expect(volunteerItems()).toEqual(itemsBefore);
  });

  it("force-clears a lower third that is on air when switching", async () => {
    const socket = await connect();
    const { a } = await prepareTwoSessions(socket);
    const item = volunteerItems()[0]!;
    await lowerThird(socket, { type: "activate", itemId: item.id, skipAnimation: true });
    expect(server.ctx.lowerThirdService.getActive()).not.toBeNull();

    await command(socket, { type: "select", sessionId: a });
    expect(server.ctx.lowerThirdService.getActive()).toBeNull();
  });

  it("template lower thirds follow the loaded manifest and are included in every row's count", async () => {
    const socket = await connect();
    seedTemplate("lt-speaker", "Title", '{"title":"{Speaker}"}');
    const { a } = await prepareTwoSessions(socket);

    const countOf = (id: string): number => state().sessions.find((session) => session.id === id)!.lowerThirdCount;
    expect(countOf(a)).toBe(2); // A1 + speaker template
    expect(countOf(state().selectedId)).toBe(server.ctx.lowerThirdService.getLibrary().length);

    await command(socket, { type: "select", sessionId: a });
    const template = server.ctx.lowerThirdService.getLibrary().find((item) => item.source === "template");
    expect(template?.content).toEqual({ title: "Ann" });

    seedTemplate("lt-static", "Title", '{"title":"Welcome"}');
    expect(countOf(a)).toBe(3);
  });

  describe("live lock", () => {
    async function connectObs(streaming: boolean): Promise<void> {
      server.ctx.database
        .prepare(
          "INSERT INTO device_connections (id, deviceType, label, host, port, encryptedPassword, metadata, features, enabled, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("obs-1", "obs", "Main OBS", "localhost", 4455, null, "{}", "{}", 1, new Date().toISOString());
      server.fakeObs.call.mockImplementation((method: string, ...args: unknown[]) =>
        method === "GetStreamStatus" && streaming ? Promise.resolve({ outputActive: true }) : defaultObsCall!(method, ...args),
      );
      await server.ctx.obsService.connect();
    }

    // ObsService keeps its last streaming/recording flags across disconnect(), so report both outputs stopped the
    // way OBS would, then disconnect and restore the fake's default behavior. Without this the lock leaks into the
    // next test.
    afterEach(async () => {
      server.fakeObs.emit("StreamStateChanged", { outputActive: false });
      server.fakeObs.emit("RecordStateChanged", { outputActive: false });
      await server.ctx.obsService.disconnect();
      server.fakeObs.call.mockImplementation(defaultObsCall!);
    });

    it("refuses load, New, Delete All and deleting the selected session while recording, but allows deleting another", async () => {
      const socket = await connect();
      const { a, b } = await prepareTwoSessions(socket);
      await connectObs(false);
      expect((await new Promise<{ success: boolean }>((resolve) => socket.emit(CTS_OBS_COMMAND, { type: "startRecording" }, resolve))).success).toBe(true);

      for (const payload of [{ type: "select", sessionId: a }, { type: "create" }, { type: "delete-all" }, { type: "delete", sessionId: b }] as const) {
        expect(await command(socket, payload)).toEqual({ success: false, code: "RECORDING_ACTIVE" });
      }
      expect(await command(socket, { type: "delete", sessionId: a })).toEqual(expect.objectContaining({ success: true }));
      expect(state().sessions.map((session) => session.id)).toEqual([b]);

      // Auto-save continues while live.
      await updateManifest(socket, { title: "Live edit" });
      expect(state().sessions[0]!.title).toBe("Live edit");
      await new Promise((resolve) => socket.emit(CTS_OBS_COMMAND, { type: "stopRecording" }, resolve));
    });

    it("is locked when OBS is already streaming as it connects (live state is read per command, not cached)", async () => {
      const socket = await connect();
      await command(socket, { type: "create" });
      await connectObs(true);
      expect(await command(socket, { type: "create" })).toEqual({ success: false, code: "LIVESTREAM_ACTIVE" });
    });

    it.each`
      path                                      | status
      ${["starting"]}                           | ${"starting"}
      ${["starting", "streaming", "stopping"]}  | ${"stopping"}
      ${["starting", "streaming", "no_source"]} | ${"no_source"}
    `("a platform in $status locks with LIVESTREAM_ACTIVE, and unlocks once idle", async ({ path }) => {
      const socket = await connect();
      setPlatform(path);
      expect(await command(socket, { type: "create" })).toEqual({ success: false, code: "LIVESTREAM_ACTIVE" });
      resetPlatform();
      expect(await command(socket, { type: "create" })).toEqual({ success: true, outcome: { kind: "created" } });
    });
  });

  it("a second client receives the new session state, manifest and library after a load", async () => {
    const sender = await connect();
    const { a } = await prepareTwoSessions(sender);
    const other = await connect();

    const sessionState = nextEvent<SessionManagerState>(other, STC_SESSION_MANAGER_STATE);
    const manifest = nextEvent<{ manifest: Record<string, unknown> }>(other, STC_SESSION_MANIFEST_UPDATED);
    const library = nextEvent<LowerThirdState>(other, STC_LOWER_THIRD_STATE);
    await command(sender, { type: "select", sessionId: a });

    expect((await sessionState).selectedId).toBe(a);
    expect((await manifest).manifest).toEqual({ speaker: "Ann", title: "Grace" });
    expect((await library).library.filter((item) => item.source === "volunteer").map((item) => item.content)).toEqual([{ title: "A1" }]);
  });

  it("a reconnecting client receives the current state", async () => {
    const socket = await connect();
    await prepareTwoSessions(socket);
    socket.disconnect();
    const again = await connect();
    const received = nextEvent<SessionManagerState>(again, STC_SESSION_MANAGER_STATE);
    again.emit(CTS_REQUEST_INITIAL_STATE);
    expect((await received).sessions).toHaveLength(2);
  });

  it("the sender receives the state broadcast before its acknowledgement", async () => {
    const socket = await connect();
    const order: string[] = [];
    socket.on(STC_SESSION_MANAGER_STATE, () => order.push("state"));
    await new Promise<void>((resolve) =>
      socket.emit(CTS_SESSION_MANAGER_COMMAND, { type: "create" }, () => {
        order.push("ack");
        resolve();
      }),
    );
    expect(order).toEqual(["state", "ack"]);
  });

  it("resetServer leaves one empty session and an empty library", async () => {
    const socket = await connect();
    await prepareTwoSessions(socket);
    resetServer(server);
    expect(state().sessions).toHaveLength(1);
    expect(state().sessions[0]!.hasData).toBe(false);
    expect(server.ctx.manifestService.get()).toEqual({});
    expect(volunteerItems()).toEqual([]);
  });
});
