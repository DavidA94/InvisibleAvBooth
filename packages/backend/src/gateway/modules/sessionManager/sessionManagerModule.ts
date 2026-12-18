import type { Server } from "socket.io";
import { CTS_SESSION_MANAGER_COMMAND, STC_SESSION_MANAGER_STATE } from "@invisible-av-booth/shared";
import type { SessionManagerCommand, SessionManagerResult } from "@invisible-av-booth/shared";
import { eventBus } from "../../../eventBus/eventBus.js";
import { BUS_SESSION_MANAGER_STATE_CHANGED } from "../../../eventBus/types.js";
import type { SocketModule, AuthenticatedSocket } from "../socketModule.js";
import type { SessionManagerService } from "../../../services/sessionManagerService.js";
import { logger } from "../../../logger.js";

/**
 * Session ids are cuid2 strings (24 characters). The cap is generous but bounded so a hostile payload cannot push an
 * arbitrarily long string into a lookup or a log line (Req 11.10, 12.2).
 */
const MAX_SESSION_ID_LENGTH = 64;

/**
 * Narrow an untrusted socket payload to a SessionManagerCommand. Everything is checked before the service is called
 * or anything is logged: an object, one of the four types, and a bounded string id where one is required.
 */
export function parseSessionManagerCommand(payload: unknown): SessionManagerCommand | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const { type, sessionId } = payload as { type?: unknown; sessionId?: unknown };
  const validId = typeof sessionId === "string" && sessionId.length > 0 && sessionId.length <= MAX_SESSION_ID_LENGTH;
  switch (type) {
    case "create":
    case "delete-all":
      return { type };
    case "select":
    case "delete":
      return validId ? { type, sessionId } : null;
    default:
      return null;
  }
}

/**
 * Socket boundary for the Session Manager (session-manager Req 11). Every authenticated role may send commands;
 * the widget has no role rules of its own (Req 9.6).
 *
 * Ordering matters to the frontend: a command that changes state emits BUS_SESSION_MANAGER_STATE_CHANGED (and so the
 * io-wide broadcast below) synchronously inside the service call, before the acknowledgement is sent.
 */
export class SessionManagerModule implements SocketModule {
  constructor(private readonly service: SessionManagerService) {}

  register(io: Server): void {
    eventBus.subscribe(BUS_SESSION_MANAGER_STATE_CHANGED, (state) => {
      io.emit(STC_SESSION_MANAGER_STATE, state);
    });
  }

  registerSocket(auth: AuthenticatedSocket): void {
    const { socket, jwtPayload } = auth;
    socket.on(CTS_SESSION_MANAGER_COMMAND, (payload: unknown, acknowledge: unknown) => {
      // Without an acknowledgement the client cannot learn the outcome, and the widget always sends one. Ignore.
      if (typeof acknowledge !== "function") return;
      const reply = acknowledge as (result: SessionManagerResult) => void;

      const command = parseSessionManagerCommand(payload);
      if (!command) {
        logger.warn("Invalid session manager command", { userId: jwtPayload.sub });
        reply({ success: false, code: "INVALID_COMMAND" });
        return;
      }

      try {
        reply(this.dispatch(command, auth));
      } catch (error) {
        logger.error("Session manager command threw", { userId: jwtPayload.sub, context: { command: command.type, error: String(error) } });
        reply({ success: false, code: "INTERNAL_ERROR" });
      }
    });
  }

  emitInitialState(auth: AuthenticatedSocket): void {
    auth.socket.emit(STC_SESSION_MANAGER_STATE, this.service.getState());
  }

  private dispatch(command: SessionManagerCommand, auth: AuthenticatedSocket): SessionManagerResult {
    switch (command.type) {
      case "select":
        return this.service.select(command.sessionId, auth.jwtPayload);
      case "create":
        return this.service.create(auth.jwtPayload);
      case "delete":
        return this.service.delete(command.sessionId, auth.jwtPayload);
      case "delete-all":
        return this.service.deleteAll(auth.jwtPayload);
    }
  }
}
