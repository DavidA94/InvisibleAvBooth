import { TEST_ID_SWIPEABLE_ROW } from "../constants/testIds";
import { useState, useRef, useCallback, useEffect } from "react";
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode, PointerEvent as ReactPointerEvent } from "react";
import { remToPx } from "../utils/rem";
import "./SwipeableRow.css";

interface SwipeableRowProps {
  children: ReactNode;
  leftActions?: ReactNode;
  rightActions?: ReactNode;
  leftCount?: number;
  rightCount?: number;
  onOpen?: (() => void) | undefined;
  /** Called whenever revealed actions close, for any reason. Lets a list track which row is open. */
  onClose?: (() => void) | undefined;
  forceClose?: boolean | undefined;
}

/**
 * Width of one revealed action button. rem (3rem = 48px at full scale) so the revealed panel matches the
 * rem-sized buttons at every dashboard scale (Req 2.10). The gesture constants below stay px on purpose:
 * they describe how far and how fast a finger moves, which is physical and should not shrink with scale.
 */
const ACTION_WIDTH_REM = 3;
const VELOCITY_THRESHOLD = 0.3; // px/ms — a fast flick opens regardless of distance
const MIN_DISTANCE_PX = 10; // minimum movement to consider it a swipe at all

type Revealed = "none" | "left" | "right";

/**
 * A row whose secondary actions are revealed by swiping (lower-thirds spec "swipe-to-reveal"). Shared by Lower Thirds
 * and the Session Manager (session-manager design D6).
 *
 * Non-gesture access (WCAG 2.1.1, 2.5.1): the content is first in DOM order, so Tab reaches the row body before its
 * actions; focus moving into an action panel reveals it; focus leaving the row or Escape closes it. The action
 * panels are absolutely positioned under the content (`z-index` in SwipeableRow.css), so DOM order does not change
 * what is drawn.
 *
 * Click guard: a child's own onClick (e.g. the Session Manager row button) runs BEFORE this component's bubble-phase
 * handlers, so a capture-phase guard decides whether the click that follows a pointer gesture reaches the child. It
 * swallows the click only after a real swipe (moved more than MIN_DISTANCE_PX, or a panel just opened) or when a
 * panel was already open (that tap only closes it). A tap that drifts a few pixels is NOT swallowed. Clicks with
 * `detail === 0` (keyboard Enter/Space, assistive technology) are never swallowed.
 */
export function SwipeableRow({
  children,
  leftActions,
  rightActions,
  leftCount = 1,
  rightCount = 1,
  onOpen,
  onClose,
  forceClose,
}: SwipeableRowProps): ReactNode {
  const [offset, setOffset] = useState(0);
  const [revealed, setRevealed] = useState<Revealed>("none");
  const [tracking, setTracking] = useState(false);
  const trackingRef = useRef(false);
  const didDrag = useRef(false);
  const startX = useRef(0);
  const startTime = useRef(0);
  const currentOffset = useRef(0);
  const revealedRef = useRef<Revealed>("none");
  const wasRevealedAtPointerDown = useRef(false);
  const swallowNextClick = useRef(false);
  const rowRef = useRef<HTMLDivElement>(null);

  const actionWidthPx = remToPx(ACTION_WIDTH_REM);
  const leftWidth = leftActions ? leftCount * actionWidthPx : 0;
  const rightWidth = rightActions ? rightCount * actionWidthPx : 0;

  const leftThreshold = leftWidth * 0.3;
  const rightThreshold = rightWidth * 0.3;

  const settle = useCallback(
    (next: Revealed): void => {
      const previous = revealedRef.current;
      revealedRef.current = next;
      const nextOffset = next === "left" ? -leftWidth : next === "right" ? rightWidth : 0;
      currentOffset.current = nextOffset;
      setRevealed(next);
      setOffset(nextOffset);
      if (next !== "none" && previous === "none") onOpen?.();
      if (next === "none" && previous !== "none") onClose?.();
    },
    [leftWidth, rightWidth, onOpen, onClose],
  );

  useEffect(() => {
    if (forceClose && revealed !== "none") settle("none");
  }, [forceClose, revealed, settle]);

  useEffect(() => {
    const stopTracking = (): void => {
      trackingRef.current = false;
      setTracking(false);
    };

    const handleMove = (e: globalThis.PointerEvent): void => {
      if (!trackingRef.current) return;
      const delta = e.clientX - startX.current;
      let clamped = delta;
      if (!rightActions && delta > 0) clamped = 0;
      if (!leftActions && delta < 0) clamped = 0;
      if (delta < 0) clamped = Math.max(-leftWidth, clamped);
      if (delta > 0) clamped = Math.min(rightWidth, clamped);
      currentOffset.current = clamped;
      setOffset(clamped);
      // Only a real swipe counts as a drag: a tap whose finger drifts a few pixels must still activate the row.
      if (Math.abs(delta) > MIN_DISTANCE_PX) didDrag.current = true;
    };

    const handleUp = (e: globalThis.PointerEvent): void => {
      if (!trackingRef.current) return;
      stopTracking();
      const current = currentOffset.current;
      const elapsed = e.timeStamp - startTime.current;
      const velocity = Math.abs(current) / Math.max(elapsed, 1);
      const isFastFlick = velocity > VELOCITY_THRESHOLD && Math.abs(current) > MIN_DISTANCE_PX;

      let next: Revealed = "none";
      if ((current < -leftThreshold || (isFastFlick && current < 0)) && leftActions) next = "left";
      else if ((current > rightThreshold || (isFastFlick && current > 0)) && rightActions) next = "right";

      const panelJustOpened = next !== "none" && !wasRevealedAtPointerDown.current;
      if (didDrag.current || panelJustOpened || wasRevealedAtPointerDown.current) {
        swallowNextClick.current = true;
        // The click (if any) is dispatched right after pointerup. Clear the flag a tick later so a stray flag can
        // never eat a later, unrelated tap.
        setTimeout(() => {
          swallowNextClick.current = false;
        }, 0);
      }
      settle(next);
    };

    const handleCancel = (): void => {
      if (!trackingRef.current) return;
      stopTracking();
      settle("none");
    };

    document.addEventListener("pointermove", handleMove);
    document.addEventListener("pointerup", handleUp);
    document.addEventListener("pointercancel", handleCancel);
    return () => {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleUp);
      document.removeEventListener("pointercancel", handleCancel);
    };
  }, [leftActions, rightActions, leftWidth, rightWidth, leftThreshold, rightThreshold, settle]);

  const handlePointerDown = useCallback((event: ReactPointerEvent) => {
    startX.current = event.clientX;
    startTime.current = event.timeStamp;
    // Measured from zero, as before: a tap on an open row settles at 0 and closes it.
    currentOffset.current = 0;
    wasRevealedAtPointerDown.current = revealedRef.current !== "none";
    trackingRef.current = true;
    setTracking(true);
    didDrag.current = false;
    swallowNextClick.current = false;
  }, []);

  const handleContentClickCapture = useCallback((event: MouseEvent) => {
    if (event.detail === 0) return; // keyboard / assistive technology: always reaches the child
    if (!swallowNextClick.current) return;
    swallowNextClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  }, []);

  const handleActionClick = useCallback(() => {
    settle("none");
  }, [settle]);

  const revealOnFocus = (side: Revealed) => (): void => {
    if (revealedRef.current !== side) settle(side);
  };

  const handleBlur = useCallback(
    (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && rowRef.current?.contains(next)) return;
      if (revealedRef.current !== "none") settle("none");
    },
    [settle],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape" && revealedRef.current !== "none") {
        event.stopPropagation();
        settle("none");
      }
    },
    [settle],
  );

  return (
    <div
      className="swipeable-row"
      data-testid={TEST_ID_SWIPEABLE_ROW}
      data-state={revealed === "none" ? "closed" : `open-${revealed}`}
      ref={rowRef}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <div
        className={`swipeable-content ${tracking ? "swipeable-content--tracking" : ""}`}
        // Inline because the offset follows the finger every frame; it cannot be a class.
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={handlePointerDown}
        onClickCapture={handleContentClickCapture}
      >
        {children}
      </div>
      {rightActions && (
        // Width is inline because it depends on the action count passed in (count × 3rem).
        <div
          className="swipeable-actions swipeable-actions--right"
          style={{ width: `${rightCount * ACTION_WIDTH_REM}rem` }}
          onClick={handleActionClick}
          onFocus={revealOnFocus("right")}
        >
          {rightActions}
        </div>
      )}
      {leftActions && (
        <div
          className="swipeable-actions swipeable-actions--left"
          style={{ width: `${leftCount * ACTION_WIDTH_REM}rem` }}
          onClick={handleActionClick}
          onFocus={revealOnFocus("left")}
        >
          {leftActions}
        </div>
      )}
    </div>
  );
}
