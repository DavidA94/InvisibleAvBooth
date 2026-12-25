/**
 * Verse Stepping integration tests (lower-thirds spec Req 4.16-4.27).
 *
 * Runs the whole path with the real KJV data: dashboard `step-verse` command -> service -> overlay
 * `measure` -> overlay `pages` reply -> overlay `push-up` -> phase report. Uses the real table so the
 * book and testament boundaries (Genesis -> Exodus, Malachi -> Matthew) and Psalm titles are checked
 * against the data the church actually runs on, not a fixture.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { io as ioClient } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { buildTestServer, resetServer, destroyServer, loginAsAdmin } from "../harness.js";
import type { TestServer } from "../harness.js";
import {
  CTS_LOWER_THIRD_COMMAND,
  OTS_LOWER_THIRD_PAGES,
  OTS_LOWER_THIRD_PHASE,
  STO_LOWER_THIRD_MEASURE,
  STO_LOWER_THIRD_PUSH_UP,
  STO_LOWER_THIRD_STATE,
} from "@invisible-av-booth/shared";
import type { LowerThirdCommand, LowerThirdItem, PageBreakdown, ScriptureReference } from "@invisible-av-booth/shared";

let server: TestServer;
const sockets: Socket[] = [];

beforeAll(async () => {
  server = await buildTestServer({ seedKjv: true });
});
afterAll(() => destroyServer(server));
beforeEach(() => resetServer(server));
afterEach(() => {
  while (sockets.length) sockets.pop()!.disconnect();
  server.ctx.lowerThirdService.forceClear();
});

/** An overlay that behaves like the real one: answers `measure` with a one-page result and reports phases. */
async function connectFakeOverlay(options: { wide?: boolean } = {}): Promise<{ socket: Socket; pushed: LowerThirdItem[]; states: unknown[] }> {
  const socket = ioClient(`http://localhost:${server.port}/overlay`, { transports: ["websocket"] });
  sockets.push(socket);
  const pushed: LowerThirdItem[] = [];
  const states: unknown[] = [];
  socket.on(STO_LOWER_THIRD_STATE, (state) => states.push(state));
  socket.on(STO_LOWER_THIRD_MEASURE, (data: { itemId: string }) => {
    const pages: PageBreakdown = { totalPages: 1, currentPage: 1, pages: [], useWideWidth: options.wide ?? false };
    socket.emit(OTS_LOWER_THIRD_PAGES, { itemId: data.itemId, pages });
  });
  socket.on(STO_LOWER_THIRD_PUSH_UP, (data: { item: LowerThirdItem }) => {
    pushed.push(data.item);
    socket.emit(OTS_LOWER_THIRD_PHASE, "visible");
  });
  await new Promise<void>((resolve) => socket.on("connect", resolve));
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { socket, pushed, states };
}

async function connectDashboard(): Promise<Socket> {
  const cookie = await loginAsAdmin(server.agent, server.ctx.authService);
  const token = cookie.split("token=")[1]?.split(";")[0] ?? "";
  const socket = ioClient(`http://localhost:${server.port}`, { transports: ["websocket"], auth: { token } });
  sockets.push(socket);
  await new Promise<void>((resolve) => socket.on("connect", resolve));
  return socket;
}

function sendCommand(socket: Socket, command: LowerThirdCommand): Promise<{ success: boolean; error?: string }> {
  return new Promise((resolve) => {
    socket.emit(CTS_LOWER_THIRD_COMMAND, command, (result: { success: boolean; error?: string }) => resolve(result));
  });
}

async function waitFor(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Put a single-page scripture on air and settle it, so stepping starts from a quiet `visible` phase. */
function showSinglePage(reference: ScriptureReference): void {
  const service = server.ctx.lowerThirdService;
  const added = service.addToLibrary({ type: "Scripture", content: { reference } });
  if (!added.success) throw new Error(added.error);
  const last = reference.verseEnd ?? reference.verse;
  service.reportPages(added.value.id, {
    totalPages: 1,
    currentPage: 1,
    pages: [{ pageNumber: 1, startVerse: reference.verse, endVerse: last }],
    useWideWidth: false,
  });
  service.activate(added.value.id);
  service.reportPhase("visible");
}

describe("Verse Stepping end to end", () => {
  it("steps out, further out, and back to the planned page, with the overlay receiving each push-up", async () => {
    const overlay = await connectFakeOverlay({ wide: true });
    const dashboard = await connectDashboard();
    showSinglePage({ bookId: 43, chapter: 3, verse: 16 });

    expect((await sendCommand(dashboard, { type: "step-verse", direction: "next" })).success).toBe(true);
    await waitFor(() => overlay.pushed.length === 1, "first push-up");
    expect(overlay.pushed[0]!.content).toMatchObject({ formattedReference: "John 3:17" });
    expect(overlay.pushed[0]!.pages!.useWideWidth).toBe(true);
    expect(overlay.pushed[0]!.id).not.toBe(server.ctx.lowerThirdService.getActive()!.id);

    await waitFor(() => !server.ctx.lowerThirdService.isTransitionLocked(), "unlock");
    await sendCommand(dashboard, { type: "step-verse", direction: "next" });
    await waitFor(() => overlay.pushed.length === 2, "second push-up");
    expect(overlay.pushed[1]!.content).toMatchObject({ formattedReference: "John 3:18" });

    await waitFor(() => !server.ctx.lowerThirdService.isTransitionLocked(), "unlock");
    await sendCommand(dashboard, { type: "step-verse", direction: "previous" });
    await waitFor(() => overlay.pushed.length === 3, "step back");
    await waitFor(() => !server.ctx.lowerThirdService.isTransitionLocked(), "unlock");
    await sendCommand(dashboard, { type: "step-verse", direction: "previous" });
    await waitFor(() => overlay.pushed.length === 4, "return");
    // The return is the planned item itself, same id as the library item.
    expect(overlay.pushed[3]!.id).toBe(server.ctx.lowerThirdService.getActive()!.id);
    expect(overlay.pushed[3]!.content).toMatchObject({ formattedReference: "John 3:16" });
    expect(server.ctx.lowerThirdService.getFullState().verseStep!.outside).toBeNull();
  });

  it("crosses a book and testament boundary using the real data", async () => {
    const overlay = await connectFakeOverlay();
    const dashboard = await connectDashboard();

    showSinglePage({ bookId: 1, chapter: 50, verse: 26 });
    expect(server.ctx.lowerThirdService.getFullState().verseStep!.next).toMatchObject({ crossesBook: true, crossesChapter: true });
    await sendCommand(dashboard, { type: "step-verse", direction: "next" });
    await waitFor(() => overlay.pushed.length === 1, "Exodus push-up");
    expect(overlay.pushed[0]!.content).toMatchObject({ formattedReference: "Exodus 1:1" });

    server.ctx.lowerThirdService.forceClear();
    showSinglePage({ bookId: 39, chapter: 4, verse: 6 });
    await sendCommand(dashboard, { type: "step-verse", direction: "next" });
    await waitFor(() => overlay.pushed.length === 2, "Matthew push-up");
    expect(overlay.pushed[1]!.content).toMatchObject({ formattedReference: "Matthew 1:1" });
  });

  it("steps back from a Psalm's first verse to its title, then into the previous Psalm", async () => {
    const overlay = await connectFakeOverlay();
    const dashboard = await connectDashboard();
    showSinglePage({ bookId: 19, chapter: 3, verse: 1 });

    await sendCommand(dashboard, { type: "step-verse", direction: "previous" });
    await waitFor(() => overlay.pushed.length === 1, "title push-up");
    expect(overlay.pushed[0]!.content).toMatchObject({ formattedReference: "Psalms 3 (title)", verses: [{ verseNumber: 0 }] });

    await waitFor(() => !server.ctx.lowerThirdService.isTransitionLocked(), "unlock");
    await sendCommand(dashboard, { type: "step-verse", direction: "previous" });
    await waitFor(() => overlay.pushed.length === 2, "previous Psalm push-up");
    expect(overlay.pushed[1]!.content).toMatchObject({ formattedReference: "Psalms 2:12" });
  });

  it("rejects stepping past the ends of the Bible and sends the overlay nothing", async () => {
    const overlay = await connectFakeOverlay();
    const dashboard = await connectDashboard();
    showSinglePage({ bookId: 1, chapter: 1, verse: 1 });

    const result = await sendCommand(dashboard, { type: "step-verse", direction: "previous" });
    expect(result).toEqual({ success: false, error: "No earlier verse to show" });
    expect(overlay.pushed).toHaveLength(0);
  });

  it("rejects page-next while an Extra Verse is on screen", async () => {
    const overlay = await connectFakeOverlay();
    const dashboard = await connectDashboard();
    showSinglePage({ bookId: 43, chapter: 3, verse: 16 });
    await sendCommand(dashboard, { type: "step-verse", direction: "next" });
    await waitFor(() => overlay.pushed.length === 1 && !server.ctx.lowerThirdService.isTransitionLocked(), "settled");

    expect(await sendCommand(dashboard, { type: "page-next" })).toEqual({ success: false, error: "Return to the planned verses first" });
  });

  it("a reconnecting overlay is told about the Extra Verse, not the planned page", async () => {
    const first = await connectFakeOverlay();
    const dashboard = await connectDashboard();
    showSinglePage({ bookId: 43, chapter: 3, verse: 16 });
    await sendCommand(dashboard, { type: "step-verse", direction: "next" });
    await waitFor(() => first.pushed.length === 1 && !server.ctx.lowerThirdService.isTransitionLocked(), "settled");

    const second = await connectFakeOverlay();
    await waitFor(() => second.states.length > 0, "state for the new overlay");
    const state = second.states[0] as { active: LowerThirdItem };
    expect(state.active.content).toMatchObject({ formattedReference: "John 3:17" });
  });
});
