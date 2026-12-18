import { describe, it, expect, beforeEach } from "vitest";
import { MAX_SESSIONS } from "@invisible-av-booth/shared";
import { useStore } from "./index";
import { INITIAL_SESSION_MANAGER_STATE } from "./sessionManagerSlice";

describe("sessionManagerSlice", () => {
  beforeEach(() => {
    useStore.setState({ sessionManagerState: INITIAL_SESSION_MANAGER_STATE });
  });

  it("starts with no sessions and no selection (first state not received)", () => {
    expect(useStore.getState().sessionManagerState).toEqual({ sessions: [], selectedId: "", maxSessions: MAX_SESSIONS });
  });

  it("replaces the whole state", () => {
    const next = { sessions: [{ id: "s1", speaker: "Ann", title: "", lowerThirdCount: 2, hasData: true }], selectedId: "s1", maxSessions: 20 };
    useStore.getState().setSessionManagerState(next);
    expect(useStore.getState().sessionManagerState).toEqual(next);
  });
});
