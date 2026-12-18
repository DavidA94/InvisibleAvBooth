import type { StateCreator } from "zustand";
import { MAX_SESSIONS } from "@invisible-av-booth/shared";
import type { SessionManagerState } from "@invisible-av-booth/shared";

/**
 * Session Manager summaries as last broadcast by the backend (session-manager Req 11.3).
 *
 * Not to be confused with `sessionManifestSlice`, which holds the ONE live manifest being edited. This slice holds
 * the list of saved sessions and which one is loaded; it never holds manifests or lower thirds itself.
 *
 * `selectedId === ""` means the first state has not arrived yet: the widget shows a loading state and sends no
 * commands until it does (Req 9.7).
 */
export const INITIAL_SESSION_MANAGER_STATE: SessionManagerState = { sessions: [], selectedId: "", maxSessions: MAX_SESSIONS };

export interface SessionManagerSlice {
  sessionManagerState: SessionManagerState;
  setSessionManagerState: (state: SessionManagerState) => void;
}

export const createSessionManagerSlice: StateCreator<SessionManagerSlice> = (set) => ({
  sessionManagerState: INITIAL_SESSION_MANAGER_STATE,
  setSessionManagerState: (sessionManagerState) => set({ sessionManagerState }),
});
