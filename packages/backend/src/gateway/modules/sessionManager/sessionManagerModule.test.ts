import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CTS_SESSION_MANAGER_COMMAND, STC_SESSION_MANAGER_STATE } from "@invisible-av-booth/shared";
import type { SessionManagerState } from "@invisible-av-booth/shared";
import { SessionManagerModule, parseSessionManagerCommand } from "./sessionManagerModule.js";
import { eventBus } from "../../../eventBus/eventBus.js";
import { BUS_SESSION_MANAGER_STATE_CHANGED } from "../../../eventBus/types.js";
import { logger } from "../../../logger.js";
import type { Role } from "@invisible-av-booth/shared";

const STATE: SessionManagerState = { sessions: [{ id: "s1", speaker: "", title: "", lowerThirdCount: 0, hasData: false }], selectedId: "s1", maxSessions: 20 };

const mockService = {
  getState: vi.fn(() => STATE),
  select: vi.fn(() => ({ success: true, outcome: { kind: "selected", displayName: "Ann" } })),
  create: vi.fn(() => ({ success: true, outcome: { kind: "created" } })),
  delete: vi.fn(() => ({ success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } })),
  deleteAll: vi.fn(() => ({ success: true, outcome: { kind: "deleted-all" } })),
};

function jwt(role: Role = "AvVolunteer"): { sub: string; username: string; role: Role; iat: number; exp: number } {
  return { sub: "u1", username: "user", role, iat: 0, exp: 9999999999 };
}

function connect(role: Role = "AvVolunteer"): (payload: unknown, acknowledge?: unknown) => void {
  const socket = { on: vi.fn(), emit: vi.fn() };
  new SessionManagerModule(mockService as never).registerSocket({ socket, jwtPayload: jwt(role) } as never);
  const handler = socket.on.mock.calls.find((call) => call[0] === CTS_SESSION_MANAGER_COMMAND)?.[1];
  return handler as (payload: unknown, acknowledge?: unknown) => void;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  eventBus.removeAllListeners();
  vi.restoreAllMocks();
});

describe("parseSessionManagerCommand", () => {
  it.each`
    payload                                          | expected
    ${{ type: "create" }}                            | ${{ type: "create" }}
    ${{ type: "delete-all", sessionId: "extra" }}    | ${{ type: "delete-all" }}
    ${{ type: "select", sessionId: "s1" }}           | ${{ type: "select", sessionId: "s1" }}
    ${{ type: "delete", sessionId: "s1" }}           | ${{ type: "delete", sessionId: "s1" }}
    ${null}                                          | ${null}
    ${undefined}                                     | ${null}
    ${"create"}                                      | ${null}
    ${42}                                            | ${null}
    ${[{ type: "create" }]}                          | ${null}
    ${{}}                                            | ${null}
    ${{ type: "reset" }}                             | ${null}
    ${{ type: "select" }}                            | ${null}
    ${{ type: "select", sessionId: "" }}             | ${null}
    ${{ type: "select", sessionId: 7 }}              | ${null}
    ${{ type: "delete", sessionId: { id: "s1" } }}   | ${null}
    ${{ type: "delete", sessionId: "x".repeat(65) }} | ${null}
  `("$payload → $expected", ({ payload, expected }) => {
    expect(parseSessionManagerCommand(payload)).toEqual(expected);
  });

  it("accepts an id at the length limit", () => {
    expect(parseSessionManagerCommand({ type: "select", sessionId: "x".repeat(64) })).toEqual({ type: "select", sessionId: "x".repeat(64) });
  });
});

describe("SessionManagerModule", () => {
  it("broadcasts every state change to all clients", () => {
    const io = { emit: vi.fn() };
    new SessionManagerModule(mockService as never).register(io as never);
    eventBus.emit(BUS_SESSION_MANAGER_STATE_CHANGED, STATE);
    expect(io.emit).toHaveBeenCalledWith(STC_SESSION_MANAGER_STATE, STATE);
  });

  it("sends the current state as initial state", () => {
    const socket = { on: vi.fn(), emit: vi.fn() };
    new SessionManagerModule(mockService as never).emitInitialState({ socket, jwtPayload: jwt() } as never);
    expect(socket.emit).toHaveBeenCalledWith(STC_SESSION_MANAGER_STATE, STATE);
  });

  it.each`
    payload                                | method         | args
    ${{ type: "select", sessionId: "s1" }} | ${"select"}    | ${["s1"]}
    ${{ type: "create" }}                  | ${"create"}    | ${[]}
    ${{ type: "delete", sessionId: "s2" }} | ${"delete"}    | ${["s2"]}
    ${{ type: "delete-all" }}              | ${"deleteAll"} | ${[]}
  `("dispatches $payload.type to $method and acknowledges the result", ({ payload, method, args }) => {
    const acknowledge = vi.fn();
    connect()(payload, acknowledge);
    const fn = mockService[method as keyof typeof mockService] as ReturnType<typeof vi.fn>;
    expect(fn).toHaveBeenCalledWith(...args, jwt());
    expect(acknowledge).toHaveBeenCalledWith(fn.mock.results[0]!.value);
  });

  it.each<Role>(["AvVolunteer", "AvPowerUser", "ADMIN"])("accepts commands from %s", (role) => {
    const acknowledge = vi.fn();
    connect(role)({ type: "create" }, acknowledge);
    expect(acknowledge).toHaveBeenCalledWith({ success: true, outcome: { kind: "created" } });
  });

  it("acknowledges INVALID_COMMAND for a malformed payload without calling the service", () => {
    const warn = vi.spyOn(logger, "warn");
    const acknowledge = vi.fn();
    connect()({ type: "select", sessionId: 12 }, acknowledge);
    expect(acknowledge).toHaveBeenCalledWith({ success: false, code: "INVALID_COMMAND" });
    expect(mockService.select).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("Invalid session manager command", { userId: "u1" });
  });

  it("ignores a command sent without an acknowledgement function", () => {
    const handler = connect();
    expect(() => handler({ type: "create" })).not.toThrow();
    expect(() => handler({ type: "create" }, "not a function")).not.toThrow();
    expect(mockService.create).not.toHaveBeenCalled();
  });

  it("acknowledges INTERNAL_ERROR when the service throws", () => {
    const error = vi.spyOn(logger, "error");
    mockService.create.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const acknowledge = vi.fn();
    connect()({ type: "create" }, acknowledge);
    expect(acknowledge).toHaveBeenCalledWith({ success: false, code: "INTERNAL_ERROR" });
    expect(error).toHaveBeenCalledWith("Session manager command threw", expect.objectContaining({ userId: "u1" }));
  });
});
