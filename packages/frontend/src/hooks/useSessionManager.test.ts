import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { CTS_SESSION_MANAGER_COMMAND } from "@invisible-av-booth/shared";
import { useSessionManager, SESSION_COMMAND_TIMEOUT_MS } from "./useSessionManager";
import type { SessionManagerCommandResult } from "./useSessionManager";
import { useStore } from "../store";
import { INITIAL_SESSION_MANAGER_STATE } from "../store/sessionManagerSlice";

type Handler = (...args: unknown[]) => void;
const listeners: Record<string, Handler[]> = {};
const mockSocket = {
  emit: vi.fn(),
  on: vi.fn((event: string, handler: Handler) => {
    (listeners[event] ??= []).push(handler);
  }),
  off: vi.fn((event: string, handler: Handler) => {
    listeners[event] = (listeners[event] ?? []).filter((candidate) => candidate !== handler);
  }),
};
let socket: typeof mockSocket | null = mockSocket;

vi.mock("../providers/SocketProvider", () => ({
  useSocket: () => socket,
}));

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(listeners)) delete listeners[key];
  socket = mockSocket;
  useStore.setState({ sessionManagerState: INITIAL_SESSION_MANAGER_STATE });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useSessionManager", () => {
  it("returns the session state from the store", () => {
    const { result } = renderHook(() => useSessionManager());
    expect(result.current.state).toEqual(INITIAL_SESSION_MANAGER_STATE);
  });

  it("resolves NOT_CONNECTED without emitting when there is no socket", async () => {
    socket = null;
    const { result } = renderHook(() => useSessionManager());
    expect(await result.current.sendCommand({ type: "create" })).toEqual({ success: false, code: "NOT_CONNECTED" });
  });

  it("emits the command and resolves with the acknowledgement, then stops listening for disconnect", async () => {
    mockSocket.emit.mockImplementation((_event: string, _command: unknown, acknowledge: (result: unknown) => void) =>
      acknowledge({ success: true, outcome: { kind: "created" } }),
    );
    const { result } = renderHook(() => useSessionManager());
    const response = await act(() => result.current.sendCommand({ type: "create" }));
    expect(mockSocket.emit).toHaveBeenCalledWith(CTS_SESSION_MANAGER_COMMAND, { type: "create" }, expect.any(Function));
    expect(response).toEqual({ success: true, outcome: { kind: "created" } });
    expect(listeners["disconnect"]).toEqual([]);
  });

  it("passes backend failures through unchanged", async () => {
    mockSocket.emit.mockImplementation((_event: string, _command: unknown, acknowledge: (result: unknown) => void) =>
      acknowledge({ success: false, code: "LIVESTREAM_ACTIVE" }),
    );
    const { result } = renderHook(() => useSessionManager());
    expect(await result.current.sendCommand({ type: "delete-all" })).toEqual({ success: false, code: "LIVESTREAM_ACTIVE" });
  });

  it("resolves TIMEOUT after 5 seconds without an acknowledgement, and ignores a late one", async () => {
    vi.useFakeTimers();
    let lateAcknowledge: ((result: unknown) => void) | undefined;
    mockSocket.emit.mockImplementation((_event: string, _command: unknown, acknowledge: (result: unknown) => void) => {
      lateAcknowledge = acknowledge;
    });
    const { result } = renderHook(() => useSessionManager());
    let response: SessionManagerCommandResult | undefined;
    void result.current.sendCommand({ type: "create" }).then((value) => (response = value));

    await vi.advanceTimersByTimeAsync(SESSION_COMMAND_TIMEOUT_MS - 1);
    expect(response).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(response).toEqual({ success: false, code: "TIMEOUT" });

    lateAcknowledge?.({ success: true, outcome: { kind: "created" } });
    await Promise.resolve();
    expect(response).toEqual({ success: false, code: "TIMEOUT" });
  });

  it("resolves NOT_CONNECTED when the socket disconnects while waiting", async () => {
    vi.useFakeTimers();
    mockSocket.emit.mockImplementation(() => undefined);
    const { result } = renderHook(() => useSessionManager());
    const pending = result.current.sendCommand({ type: "select", sessionId: "s1" });
    listeners["disconnect"]?.forEach((handler) => handler("transport close"));
    expect(await pending).toEqual({ success: false, code: "NOT_CONNECTED" });
    // The timeout was cleared, so nothing else fires later.
    expect(vi.getTimerCount()).toBe(0);
  });
});
