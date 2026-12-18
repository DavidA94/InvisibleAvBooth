import { describe, it, expect } from "vitest";
import type { SessionManagerCommand, SessionManagerState, SessionSummary } from "@invisible-av-booth/shared";
import type { SessionManagerCommandResult } from "../../hooks/useSessionManager";
import {
  GENERIC_FAILURE_MESSAGE,
  TIMEOUT_MAYBE_APPLIED_MESSAGE,
  formatDeleteAllTitle,
  formatLowerThirdCount,
  getActionName,
  getBlockedToastMessage,
  getLiveReason,
  getLockStatusText,
  getResultToastMessage,
  getRowAccessibleName,
  isUnexpectedFailure,
  needsDeleteAllConfirmation,
  needsDeleteConfirmation,
} from "./sessionManagerLogic";
import type { LiveReason, SessionActionName } from "./sessionManagerLogic";

const SELECT: SessionManagerCommand = { type: "select", sessionId: "s1" };
const CREATE: SessionManagerCommand = { type: "create" };
const DELETE: SessionManagerCommand = { type: "delete", sessionId: "s1" };
const DELETE_ALL: SessionManagerCommand = { type: "delete-all" };

function summary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id: "s1", speaker: "", title: "", lowerThirdCount: 0, hasData: false, ...overrides };
}

describe("formatLowerThirdCount", () => {
  it.each`
    count | expected
    ${0}  | ${"0 lower thirds"}
    ${1}  | ${"1 lower third"}
    ${2}  | ${"2 lower thirds"}
    ${12} | ${"12 lower thirds"}
  `("$count → $expected", ({ count, expected }: { count: number; expected: string }) => {
    expect(formatLowerThirdCount(count)).toBe(expected);
  });
});

describe("getLiveReason", () => {
  it.each`
    livestream | recording | expected
    ${false}   | ${false}  | ${null}
    ${true}    | ${false}  | ${"livestream"}
    ${false}   | ${true}   | ${"recording"}
    ${true}    | ${true}   | ${"livestream"}
  `("livestream=$livestream recording=$recording → $expected", ({ livestream, recording, expected }) => {
    expect(getLiveReason({ livestream, recording })).toBe(expected);
  });
});

describe("getBlockedToastMessage", () => {
  it.each`
    action               | reason          | expected
    ${"load"}            | ${"livestream"} | ${"Loading a session cannot be done while a livestream is in progress"}
    ${"create"}          | ${"livestream"} | ${"Creating a session cannot be done while a livestream is in progress"}
    ${"delete-all"}      | ${"livestream"} | ${"Deleting all sessions cannot be done while a livestream is in progress"}
    ${"delete-selected"} | ${"livestream"} | ${"Deleting the selected session cannot be done while a livestream is in progress"}
    ${"load"}            | ${"recording"}  | ${"Loading a session cannot be done while a recording is in progress"}
    ${"create"}          | ${"recording"}  | ${"Creating a session cannot be done while a recording is in progress"}
    ${"delete-all"}      | ${"recording"}  | ${"Deleting all sessions cannot be done while a recording is in progress"}
    ${"delete-selected"} | ${"recording"}  | ${"Deleting the selected session cannot be done while a recording is in progress"}
  `("$action / $reason", ({ action, reason, expected }: { action: SessionActionName; reason: LiveReason; expected: string }) => {
    expect(getBlockedToastMessage(action, reason)).toBe(expected);
  });
});

describe("getLockStatusText", () => {
  it("names the lock and how to get out of it", () => {
    expect(getLockStatusText("livestream")).toBe("Locked while live. Stop the stream to change sessions.");
    expect(getLockStatusText("recording")).toBe("Locked while recording. Stop recording to change sessions.");
  });
});

describe("getActionName", () => {
  it.each`
    command       | expected
    ${SELECT}     | ${"load"}
    ${CREATE}     | ${"create"}
    ${DELETE}     | ${"delete-selected"}
    ${DELETE_ALL} | ${"delete-all"}
  `("$command.type → $expected", ({ command, expected }) => {
    expect(getActionName(command)).toBe(expected);
  });
});

describe("getResultToastMessage", () => {
  it.each`
    scenario                                 | command       | result                                                                                                             | message                                                                            | severity
    ${"load"}                                | ${SELECT}     | ${{ success: true, outcome: { kind: "selected", displayName: "Pastor Lee" } }}                                     | ${"Loaded Pastor Lee"}                                                             | ${"info"}
    ${"new"}                                 | ${CREATE}     | ${{ success: true, outcome: { kind: "created" } }}                                                                 | ${"New session created"}                                                           | ${"info"}
    ${"delete other"}                        | ${DELETE}     | ${{ success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } }}                        | ${"Session deleted"}                                                               | ${"info"}
    ${"delete selected → neighbor"}          | ${DELETE}     | ${{ success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor", displayName: "Bob" } }} | ${"Session deleted. Loaded Bob."}                                                  | ${"info"}
    ${"delete selected → neighbor, no name"} | ${DELETE}     | ${{ success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor" } }}                     | ${"Session deleted. Loaded New Session."}                                          | ${"info"}
    ${"delete last → new"}                   | ${DELETE}     | ${{ success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "new" } }}                          | ${"Session deleted. New session created."}                                         | ${"info"}
    ${"delete all"}                          | ${DELETE_ALL} | ${{ success: true, outcome: { kind: "deleted-all" } }}                                                             | ${"All sessions cleared"}                                                          | ${"info"}
    ${"nothing to clear"}                    | ${DELETE_ALL} | ${{ success: true, outcome: { kind: "nothing-to-clear" } }}                                                        | ${"Nothing to clear"}                                                              | ${"info"}
    ${"load while live"}                     | ${SELECT}     | ${{ success: false, code: "LIVESTREAM_ACTIVE" }}                                                                   | ${"Loading a session cannot be done while a livestream is in progress"}            | ${"warning"}
    ${"delete selected while rec"}           | ${DELETE}     | ${{ success: false, code: "RECORDING_ACTIVE" }}                                                                    | ${"Deleting the selected session cannot be done while a recording is in progress"} | ${"warning"}
    ${"limit"}                               | ${CREATE}     | ${{ success: false, code: "SESSION_LIMIT_REACHED" }}                                                               | ${"Session limit reached (20). Delete a session to add another."}                  | ${"warning"}
    ${"load of a missing session"}           | ${SELECT}     | ${{ success: false, code: "SESSION_NOT_FOUND" }}                                                                   | ${"That session no longer exists"}                                                 | ${"warning"}
    ${"delete of a missing session"}         | ${DELETE}     | ${{ success: false, code: "SESSION_NOT_FOUND" }}                                                                   | ${"Session already deleted"}                                                       | ${"info"}
    ${"create timeout"}                      | ${CREATE}     | ${{ success: false, code: "TIMEOUT" }}                                                                             | ${TIMEOUT_MAYBE_APPLIED_MESSAGE}                                                   | ${"error"}
    ${"delete-all timeout"}                  | ${DELETE_ALL} | ${{ success: false, code: "TIMEOUT" }}                                                                             | ${TIMEOUT_MAYBE_APPLIED_MESSAGE}                                                   | ${"error"}
    ${"load timeout"}                        | ${SELECT}     | ${{ success: false, code: "TIMEOUT" }}                                                                             | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
    ${"delete timeout"}                      | ${DELETE}     | ${{ success: false, code: "TIMEOUT" }}                                                                             | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
    ${"not connected"}                       | ${CREATE}     | ${{ success: false, code: "NOT_CONNECTED" }}                                                                       | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
    ${"invalid command"}                     | ${SELECT}     | ${{ success: false, code: "INVALID_COMMAND" }}                                                                     | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
    ${"internal error"}                      | ${SELECT}     | ${{ success: false, code: "INTERNAL_ERROR" }}                                                                      | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
    ${"unknown code"}                        | ${SELECT}     | ${{ success: false, code: "SOMETHING_NEW" }}                                                                       | ${GENERIC_FAILURE_MESSAGE}                                                         | ${"error"}
  `("$scenario", ({ command, result, message, severity }) => {
    expect(getResultToastMessage(command, result as SessionManagerCommandResult, 20)).toEqual({ message, severity });
  });

  it("returns null for tapping the already-selected session", () => {
    expect(getResultToastMessage(SELECT, { success: true, outcome: { kind: "already-selected" } }, 20)).toBeNull();
  });

  it("uses maxSessions from state in the limit toast", () => {
    expect(getResultToastMessage(CREATE, { success: false, code: "SESSION_LIMIT_REACHED" }, 30)?.message).toBe(
      "Session limit reached (30). Delete a session to add another.",
    );
  });
});

describe("isUnexpectedFailure", () => {
  it.each`
    result                                               | expected
    ${{ success: true, outcome: { kind: "created" } }}   | ${false}
    ${{ success: false, code: "LIVESTREAM_ACTIVE" }}     | ${false}
    ${{ success: false, code: "RECORDING_ACTIVE" }}      | ${false}
    ${{ success: false, code: "SESSION_LIMIT_REACHED" }} | ${false}
    ${{ success: false, code: "SESSION_NOT_FOUND" }}     | ${false}
    ${{ success: false, code: "NOT_CONNECTED" }}         | ${true}
    ${{ success: false, code: "TIMEOUT" }}               | ${true}
    ${{ success: false, code: "INVALID_COMMAND" }}       | ${true}
    ${{ success: false, code: "INTERNAL_ERROR" }}        | ${true}
  `("$result → $expected", ({ result, expected }) => {
    expect(isUnexpectedFailure(result as SessionManagerCommandResult)).toBe(expected);
  });
});

describe("confirmations", () => {
  it("asks before deleting only a session with data", () => {
    expect(needsDeleteConfirmation(summary({ hasData: true }))).toBe(true);
    expect(needsDeleteConfirmation(summary({ hasData: false }))).toBe(false);
  });

  it("asks before deleting all only when some session has data", () => {
    const state = (flags: boolean[]): SessionManagerState => ({
      sessions: flags.map((hasData, index) => summary({ id: `s${index}`, hasData })),
      selectedId: "s0",
      maxSessions: 20,
    });
    expect(needsDeleteAllConfirmation(state([false]))).toBe(false);
    expect(needsDeleteAllConfirmation(state([false, false, false]))).toBe(false);
    expect(needsDeleteAllConfirmation(state([false, true]))).toBe(true);
  });

  it("titles the Delete All confirmation with the session count", () => {
    expect(formatDeleteAllTitle(3)).toBe("Delete all sessions (3)?");
  });
});

describe("getRowAccessibleName", () => {
  it.each`
    row                                                                | isSelected | expected
    ${summary()}                                                       | ${false}   | ${"New Session, 0 lower thirds"}
    ${summary({ speaker: "Ann", title: "Grace", lowerThirdCount: 1 })} | ${true}    | ${"Ann, Grace, 1 lower third, selected"}
    ${summary({ speaker: "Bob", lowerThirdCount: 3 })}                 | ${false}   | ${"Bob, 3 lower thirds"}
  `("$expected", ({ row, isSelected, expected }) => {
    expect(getRowAccessibleName(row, isSelected)).toBe(expected);
  });
});
