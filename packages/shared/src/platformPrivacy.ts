/**
 * Privacy values each streaming platform accepts for a broadcast.
 *
 * Why this lives in shared: the Manage Streams dropdown (frontend) and the backend
 * validation of a per-broadcast override must agree on the same list. If they drift,
 * the dropdown offers a choice the backend rejects, or the backend accepts a value
 * the platform API refuses at go-live time.
 *
 * YouTube uses privacyStatus words; Facebook uses its own audience enums. A value that
 * is valid for one platform is never valid for the other, so validation is per platform.
 */
export const PLATFORM_PRIVACY_VALUES: Readonly<Record<string, readonly string[]>> = {
  youtube: ["public", "unlisted", "private"],
  facebook: ["EVERYONE", "ALL_FRIENDS", "SELF"],
};

export function isValidPlatformPrivacy(platformType: string, value: string): boolean {
  return PLATFORM_PRIVACY_VALUES[platformType]?.includes(value) ?? false;
}
