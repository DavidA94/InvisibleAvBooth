import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePtzMove } from "./usePtzMove";
import { CTS_CAMERA_PTZ_MOVE_START, CTS_CAMERA_PTZ_MOVE_KEEPALIVE, CTS_CAMERA_PTZ_MOVE_STOP } from "@invisible-av-booth/shared";
import { KEEPALIVE_INTERVAL_MS, RAMP_UP_SECONDS, UPDATE_INTERVAL_MS } from "../utils/ptzTuning";

const mockEmit = vi.fn();
vi.mock("../providers/SocketProvider", () => ({
  useSocket: () => ({ emit: mockEmit, connected: true }),
}));

/** Every keepalive emit so far, in order, as { pan, tilt }. */
function keepalives(): Array<{ pan: number; tilt: number }> {
  return mockEmit.mock.calls.filter((call) => call[0] === CTS_CAMERA_PTZ_MOVE_KEEPALIVE).map((call) => ({ pan: call[1].pan, tilt: call[1].tilt }));
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("usePtzMove", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockEmit.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("starting", () => {
    it("emits move:start at once, already moving but one gentle ramp step above zero", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 1, -1));
      const [event, payload] = mockEmit.mock.calls[0]!;
      expect(event).toBe(CTS_CAMERA_PTZ_MOVE_START);
      expect(payload.cameraId).toBe("cam1");
      expect(payload.pan).toBeGreaterThan(0);
      expect(payload.pan).toBeLessThan(0.3);
      expect(payload.tilt).toBeLessThan(0);
      expect(payload.tilt).toBeGreaterThan(-0.3);
    });

    it("does not exceed the wanted speed on the first step for a very gentle push", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.05, 0));
      expect(mockEmit.mock.calls[0]![1]).toMatchObject({ pan: 0.05, tilt: 0 });
    });
  });

  describe("ramping", () => {
    it("rises toward the wanted speed over about RAMP_UP_SECONDS and then holds it", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 1, 0));
      advance(RAMP_UP_SECONDS * 1000 + UPDATE_INTERVAL_MS * 2);
      const sent = keepalives();
      expect(sent[sent.length - 1]!.pan).toBe(1);
      // Strictly non-decreasing on the way up.
      for (let index = 1; index < sent.length; index++) expect(sent[index]!.pan).toBeGreaterThanOrEqual(sent[index - 1]!.pan);
    });

    it("sends a changed speed on the next tick, not on the next keepalive", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.5, 0));
      advance(1000); // settle at 0.5
      mockEmit.mockClear();

      act(() => result.current.updateMove(0.2, 0));
      advance(UPDATE_INTERVAL_MS);

      // Well inside one keepalive interval, and already on its way down.
      expect(UPDATE_INTERVAL_MS).toBeLessThan(KEEPALIVE_INTERVAL_MS);
      expect(keepalives().length).toBe(1);
      expect(keepalives()[0]!.pan).toBeLessThan(0.5);
    });

    it("eases back to zero instead of stopping dead when the wanted speed drops to zero", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.6, 0));
      advance(1000);
      mockEmit.mockClear();

      act(() => result.current.updateMove(0, 0));
      advance(1000);

      const sent = keepalives().map((speeds) => speeds.pan);
      expect(sent.length).toBeGreaterThan(2); // more than one step down, not a single jump
      expect(sent[sent.length - 1]).toBe(0);
      for (let index = 1; index < sent.length; index++) expect(sent[index]!).toBeLessThanOrEqual(sent[index - 1]!);
      // No move:stop: the session stays alive until the finger lifts.
      expect(mockEmit.mock.calls.some((call) => call[0] === CTS_CAMERA_PTZ_MOVE_STOP)).toBe(false);
    });

    it("does not send anything while the quantized speed has not changed, except the keepalive", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.3, 0));
      advance(1000); // settle
      mockEmit.mockClear();

      advance(KEEPALIVE_INTERVAL_MS * 3);

      expect(keepalives().length).toBe(3);
      expect(keepalives().every((speeds) => speeds.pan === 0.3 && speeds.tilt === 0)).toBe(true);
    });
  });

  describe("keepalive (dead-man's switch)", () => {
    it("re-sends the current speed at least every KEEPALIVE_INTERVAL_MS while held", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.3, 0));
      advance(1000);
      mockEmit.mockClear();

      advance(KEEPALIVE_INTERVAL_MS);
      expect(mockEmit).toHaveBeenCalledWith(CTS_CAMERA_PTZ_MOVE_KEEPALIVE, { cameraId: "cam1", pan: 0.3, tilt: 0 });
    });
  });

  describe("stopping", () => {
    it("stops at once with move:stop and cancels the ramp and keepalives", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 1, 0));
      advance(100);
      mockEmit.mockClear();

      act(() => result.current.stopMove());
      expect(mockEmit).toHaveBeenCalledWith(CTS_CAMERA_PTZ_MOVE_STOP, { cameraId: "cam1" });

      mockEmit.mockClear();
      advance(1000);
      expect(mockEmit).not.toHaveBeenCalled();
    });

    it("stopMove without a session does nothing", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.stopMove());
      expect(mockEmit).not.toHaveBeenCalled();
    });

    it("cleans up on unmount", () => {
      const { result, unmount } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 0.5, 0));
      mockEmit.mockClear();
      unmount();
      advance(1000);
      expect(mockEmit).not.toHaveBeenCalled();
    });

    it("a new start replaces the previous session instead of running two ramps", () => {
      const { result } = renderHook(() => usePtzMove());
      act(() => result.current.startMove("cam1", 1, 0));
      advance(500);
      act(() => result.current.startMove("cam2", 0, 1));
      mockEmit.mockClear();
      advance(200);
      expect(keepalives().length).toBeGreaterThan(0);
      expect(mockEmit.mock.calls.every((call) => call[1].cameraId === "cam2")).toBe(true);
    });
  });
});
