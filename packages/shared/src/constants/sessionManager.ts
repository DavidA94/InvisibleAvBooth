/**
 * Maximum number of sessions the backend keeps (session-manager Req 1.5).
 *
 * Why 20: an arbitrary, generous cap. A multi-service day needs well under ten. The cap bounds the list length a
 * volunteer has to scan and the per-event work in SessionManagerService (each session is summarized on every state
 * build), not memory. Raising it is a two-way door.
 */
export const MAX_SESSIONS = 20;

/** Row and toast label for a session with no speaker (Req 2.2). */
export const NEW_SESSION_DISPLAY_NAME = "New Session";

/**
 * The name shown for a session: its trimmed speaker, or "New Session" when the speaker is empty or only spaces.
 * Shared so the backend (toast outcomes) and frontend (rows) can never disagree about what a session is called.
 */
export function getSessionDisplayName(speaker: string | undefined): string {
  const trimmed = speaker?.trim() ?? "";
  return trimmed === "" ? NEW_SESSION_DISPLAY_NAME : trimmed;
}
