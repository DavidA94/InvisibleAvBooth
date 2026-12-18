import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useStore } from "../store";
import { INITIAL_OBS_STATE } from "../store/obsSlice";
import { useLiveActivity } from "./useLiveActivity";
import type { PlatformStreamState } from "../store/platformSlice";

beforeEach(() => {
  useStore.setState({ obsState: INITIAL_OBS_STATE, platformStates: new Map() });
});

describe("useLiveActivity", () => {
  it("is not live when OBS is idle and there are no platforms", () => {
    const { result } = renderHook(() => useLiveActivity());
    expect(result.current).toEqual({ livestream: false, recording: false });
  });

  it.each`
    status          | livestream
    ${"idle"}       | ${false}
    ${"error"}      | ${false}
    ${"starting"}   | ${true}
    ${"streaming"}  | ${true}
    ${"recovering"} | ${true}
    ${"stopping"}   | ${true}
    ${"no_source"}  | ${true}
  `("platform $status gives livestream=$livestream", ({ status, livestream }: { status: PlatformStreamState; livestream: boolean }) => {
    useStore.setState({ platformStates: new Map([["youtube", { state: status }]]) });
    const { result } = renderHook(() => useLiveActivity());
    expect(result.current.livestream).toBe(livestream);
  });

  it("reflects OBS streaming and recording", () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, streaming: true, recording: true } });
    const { result } = renderHook(() => useLiveActivity());
    expect(result.current).toEqual({ livestream: true, recording: true });
  });

  it("ignores OBS commandedState (it can be left set after a stop outside the app)", () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, commandedState: { streaming: true, recording: true } } });
    const { result } = renderHook(() => useLiveActivity());
    expect(result.current).toEqual({ livestream: false, recording: false });
  });

  it("updates when the store changes", () => {
    const { result } = renderHook(() => useLiveActivity());
    act(() => useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true } }));
    expect(result.current.recording).toBe(true);
  });
});
