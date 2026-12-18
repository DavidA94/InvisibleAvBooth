import { describe, it, expect } from "vitest";
import { computeLiveActivity, isLiveActivity } from "./liveActivity";

describe("computeLiveActivity", () => {
  it.each`
    status          | livestream
    ${"idle"}       | ${false}
    ${"error"}      | ${false}
    ${"starting"}   | ${true}
    ${"streaming"}  | ${true}
    ${"recovering"} | ${true}
    ${"stopping"}   | ${true}
    ${"no_source"}  | ${true}
  `("a single platform in $status gives livestream=$livestream", ({ status, livestream }: { status: string; livestream: boolean }) => {
    expect(computeLiveActivity({ obsStreaming: false, obsRecording: false, platformStatuses: [status] })).toEqual({ livestream, recording: false });
  });

  it.each`
    obsStreaming | obsRecording | expected
    ${false}     | ${false}     | ${{ livestream: false, recording: false }}
    ${true}      | ${false}     | ${{ livestream: true, recording: false }}
    ${false}     | ${true}      | ${{ livestream: false, recording: true }}
    ${true}      | ${true}      | ${{ livestream: true, recording: true }}
  `(
    "OBS streaming=$obsStreaming recording=$obsRecording with no platforms",
    ({ obsStreaming, obsRecording, expected }: { obsStreaming: boolean; obsRecording: boolean; expected: object }) => {
      expect(computeLiveActivity({ obsStreaming, obsRecording, platformStatuses: [] })).toEqual(expected);
    },
  );

  it("is live when any one of several platforms is live", () => {
    expect(computeLiveActivity({ obsStreaming: false, obsRecording: false, platformStatuses: ["idle", "error", "no_source"] }).livestream).toBe(true);
  });

  it("is not live when every platform is idle or error", () => {
    expect(computeLiveActivity({ obsStreaming: false, obsRecording: false, platformStatuses: ["idle", "error", "idle"] }).livestream).toBe(false);
  });

  it("recording comes only from OBS, never from platforms", () => {
    expect(computeLiveActivity({ obsStreaming: false, obsRecording: false, platformStatuses: ["streaming"] }).recording).toBe(false);
  });
});

describe("isLiveActivity", () => {
  it.each`
    livestream | recording | expected
    ${false}   | ${false}  | ${false}
    ${true}    | ${false}  | ${true}
    ${false}   | ${true}   | ${true}
    ${true}    | ${true}   | ${true}
  `(
    "livestream=$livestream recording=$recording → $expected",
    ({ livestream, recording, expected }: { livestream: boolean; recording: boolean; expected: boolean }) => {
      expect(isLiveActivity({ livestream, recording })).toBe(expected);
    },
  );
});
