// Session Manager types shared between backend and frontend (session-manager spec, design "Shared Package Changes").
//
// The backend broadcasts only SUMMARIES of sessions (design D5). The selected session's full data already reaches
// clients through the existing manifest and lower-third streams, so a second copy of that data here would be a third
// path that could disagree with the first two.

export interface SessionSummary {
  id: string;
  /** Trimmed speaker; empty string when unset. The UI turns "" into "New Session". */
  speaker: string;
  /** Trimmed title; empty string when unset. The UI omits line 2 of the row when "". */
  title: string;
  /** Volunteer items plus the template items that resolve for this session's manifest. */
  lowerThirdCount: number;
  /** See the requirements Glossary "Session Data". Drives the confirmation modals. */
  hasData: boolean;
}

export interface SessionManagerState {
  sessions: SessionSummary[];
  /** Always one of `sessions[].id` once the backend has sent state. "" only before the first state arrives. */
  selectedId: string;
  maxSessions: number;
}

export type SessionManagerCommand = { type: "select"; sessionId: string } | { type: "create" } | { type: "delete"; sessionId: string } | { type: "delete-all" };

export type SessionManagerCommandType = SessionManagerCommand["type"];

/**
 * `INTERNAL_ERROR`: the command threw (for example a load step failed and was rolled back, Req 3.10). The frontend
 * treats it like any unexpected failure (Req 13.5).
 */
export type SessionManagerErrorCode =
  "LIVESTREAM_ACTIVE" | "RECORDING_ACTIVE" | "SESSION_LIMIT_REACHED" | "SESSION_NOT_FOUND" | "INVALID_COMMAND" | "INTERNAL_ERROR";

/**
 * What a successful command did. `displayName` is resolved by the backend at the moment of the change, so a toast
 * such as "Session deleted. Loaded Pastor Lee." never re-derives the name from a list that may have changed since.
 */
export type SessionManagerOutcome =
  | { kind: "selected"; displayName: string }
  | { kind: "already-selected" }
  | { kind: "created" }
  | { kind: "deleted"; wasSelected: boolean; replacement: "neighbor" | "new" | "none"; displayName?: string }
  | { kind: "deleted-all" }
  | { kind: "nothing-to-clear" };

export type SessionManagerResult = { success: true; outcome: SessionManagerOutcome } | { success: false; code: SessionManagerErrorCode };
