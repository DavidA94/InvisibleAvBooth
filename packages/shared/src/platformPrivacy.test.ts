import { describe, it, expect } from "vitest";
import { isValidPlatformPrivacy } from "./platformPrivacy";

describe("isValidPlatformPrivacy", () => {
  it.each`
    platformType  | value            | expected
    ${"youtube"}  | ${"public"}      | ${true}
    ${"youtube"}  | ${"unlisted"}    | ${true}
    ${"youtube"}  | ${"private"}     | ${true}
    ${"youtube"}  | ${"EVERYONE"}    | ${false}
    ${"facebook"} | ${"EVERYONE"}    | ${true}
    ${"facebook"} | ${"ALL_FRIENDS"} | ${true}
    ${"facebook"} | ${"SELF"}        | ${true}
    ${"facebook"} | ${"public"}      | ${false}
    ${"tiktok"}   | ${"public"}      | ${false}
  `("$platformType accepts $value: $expected", ({ platformType, value, expected }) => {
    expect(isValidPlatformPrivacy(platformType, value)).toBe(expected);
  });
});
