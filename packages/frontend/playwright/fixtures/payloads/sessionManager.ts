import type { SessionManagerState, SessionSummary } from "@invisible-av-booth/shared";

export function sessionSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id: "s-1", speaker: "", title: "", lowerThirdCount: 0, hasData: false, ...overrides };
}

/** Two prepared sessions; the second one is loaded. */
export function sessionManagerStateDefault(overrides: Partial<SessionManagerState> = {}): SessionManagerState {
  return {
    sessions: [
      sessionSummary({ id: "s-ann", speaker: "Ann", title: "Grace", lowerThirdCount: 1, hasData: true }),
      sessionSummary({ id: "s-bob", speaker: "Bob", lowerThirdCount: 2, hasData: true }),
    ],
    selectedId: "s-bob",
    maxSessions: 20,
    ...overrides,
  };
}
