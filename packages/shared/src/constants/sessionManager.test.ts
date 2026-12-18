import { describe, it, expect } from "vitest";
import { MAX_SESSIONS, NEW_SESSION_DISPLAY_NAME, getSessionDisplayName } from "./sessionManager";

describe("sessionManager constants", () => {
  it("caps sessions at 20", () => {
    expect(MAX_SESSIONS).toBe(20);
  });

  it.each`
    speaker              | expected
    ${undefined}         | ${NEW_SESSION_DISPLAY_NAME}
    ${""}                | ${NEW_SESSION_DISPLAY_NAME}
    ${"   "}             | ${NEW_SESSION_DISPLAY_NAME}
    ${"Pastor Lee"}      | ${"Pastor Lee"}
    ${"  Pastor Lee \n"} | ${"Pastor Lee"}
  `("getSessionDisplayName($speaker) is $expected", ({ speaker, expected }: { speaker: string | undefined; expected: string }) => {
    expect(getSessionDisplayName(speaker)).toBe(expected);
  });
});
