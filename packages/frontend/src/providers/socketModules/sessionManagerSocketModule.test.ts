import { describe, it, expect, vi, beforeEach } from "vitest";
import { STC_SESSION_MANAGER_STATE } from "@invisible-av-booth/shared";
import { registerSessionManagerSocketHandlers } from "./sessionManagerSocketModule";
import { useStore } from "../../store";
import { INITIAL_SESSION_MANAGER_STATE } from "../../store/sessionManagerSlice";

function makeFakeSocket(): { on: ReturnType<typeof vi.fn>; emit: (event: string, ...args: unknown[]) => void } {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  return {
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers[event] = handler;
    }),
    emit: (event: string, ...args: unknown[]) => handlers[event]?.(...args),
  };
}

describe("sessionManagerSocketModule", () => {
  beforeEach(() => {
    useStore.setState({ sessionManagerState: INITIAL_SESSION_MANAGER_STATE, notifications: [] });
  });

  it("stores every broadcast state and raises no notification", () => {
    const socket = makeFakeSocket();
    registerSessionManagerSocketHandlers(socket as never);
    expect(socket.on).toHaveBeenCalledWith(STC_SESSION_MANAGER_STATE, expect.any(Function));

    const state = { sessions: [{ id: "s1", speaker: "", title: "", lowerThirdCount: 0, hasData: false }], selectedId: "s1", maxSessions: 20 };
    socket.emit(STC_SESSION_MANAGER_STATE, state);
    expect(useStore.getState().sessionManagerState).toEqual(state);

    const next = { ...state, sessions: [...state.sessions, { id: "s2", speaker: "Ann", title: "", lowerThirdCount: 1, hasData: true }], selectedId: "s2" };
    socket.emit(STC_SESSION_MANAGER_STATE, next);
    expect(useStore.getState().sessionManagerState).toEqual(next);
    expect(useStore.getState().notifications).toEqual([]);
  });
});
