import { useState, useEffect } from "react";
import type { RefObject } from "react";

export interface ElementSize {
  width: number;
  height: number;
}

/**
 * Observes an element's content box via ResizeObserver and returns its width AND height in CSS pixels
 * ({ 0, 0 } until the first measurement). Cleans up on unmount.
 *
 * Exists next to `useResizeObserver` (width only) because the camera widget picks its layout from both
 * dimensions, and the widgets that already mock `useResizeObserver` should not have to change.
 *
 * The element must exist when the component that calls this mounts; for content that appears later (a modal),
 * call the hook in a component that is itself rendered when the content appears.
 */
export function useElementSize(ref: RefObject<HTMLElement | null>): ElementSize {
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0 });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return size;
}
