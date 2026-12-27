import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useElementSize } from "./useElementSize";
import type { RefObject } from "react";

type ResizeCallback = (entries: ResizeObserverEntry[]) => void;

let observerCallback: ResizeCallback | null = null;
const mockDisconnect = vi.fn();
const mockObserve = vi.fn();

class MockResizeObserver {
  constructor(callback: ResizeCallback) {
    observerCallback = callback;
  }
  observe = mockObserve;
  disconnect = mockDisconnect;
  unobserve = vi.fn();
}

vi.stubGlobal("ResizeObserver", MockResizeObserver);

beforeEach(() => {
  observerCallback = null;
  vi.clearAllMocks();
});

const ref = (element: HTMLElement | null): RefObject<HTMLElement | null> => ({ current: element });
const entry = (width: number, height: number): ResizeObserverEntry => ({ contentRect: { width, height } }) as ResizeObserverEntry;

describe("useElementSize", () => {
  it("is 0 x 0 until the first measurement", () => {
    const { result } = renderHook(() => useElementSize(ref(document.createElement("div"))));
    expect(result.current).toEqual({ width: 0, height: 0 });
  });

  it("returns both dimensions when the element resizes, and follows later changes", () => {
    const { result } = renderHook(() => useElementSize(ref(document.createElement("div"))));
    act(() => observerCallback!([entry(400, 300)]));
    expect(result.current).toEqual({ width: 400, height: 300 });
    act(() => observerCallback!([entry(250, 600)]));
    expect(result.current).toEqual({ width: 250, height: 600 });
  });

  it("observes the element and disconnects on unmount", () => {
    const element = document.createElement("div");
    const { unmount } = renderHook(() => useElementSize(ref(element)));
    expect(mockObserve).toHaveBeenCalledWith(element);
    unmount();
    expect(mockDisconnect).toHaveBeenCalled();
  });

  it("does nothing when there is no element yet", () => {
    const { result } = renderHook(() => useElementSize(ref(null)));
    expect(mockObserve).not.toHaveBeenCalled();
    expect(result.current).toEqual({ width: 0, height: 0 });
  });
});
