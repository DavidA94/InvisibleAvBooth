import { AXIS_SNAP_DEGREES, AXIS_SNAP_HYSTERESIS_DEGREES, DEAD_ZONE, EXPO, QUANTIZATION, RAMP_DOWN_SECONDS, RAMP_UP_SECONDS } from "./ptzTuning";

/**
 * Pure joystick math (video-control-and-preview Req 5.18). Kept free of React and timers so every step
 * can be tested on its own, including with property tests.
 *
 * Pipeline: finger position -> dead zone -> expo curve -> axis snap -> (usePtzMove) slew-rate limit -> quantize.
 */

/** Which axis a drag is currently snapped to, or null when it is free (diagonal). */
export type SnapAxis = "pan" | "tilt" | null;

export interface ShapedStick {
  /** -1 (left) .. 1 (right). */
  pan: number;
  /** -1 (down) .. 1 (up). */
  tilt: number;
  snap: SnapAxis;
}

const STEPS_PER_UNIT = Math.round(1 / QUANTIZATION);

/**
 * Round to the nearest QUANTIZATION step. Normalizes -0 to 0 so equality checks behave.
 *
 * Counts whole steps and divides, rather than multiplying a rounded step count by 0.05: that gives values
 * like 0.30000000000000004, which are not equal to the literal 0.3 and would be sent to the camera as is.
 */
export function quantize(value: number): number {
  return Math.round(value * STEPS_PER_UNIT) / STEPS_PER_UNIT + 0;
}

/** (1 - k) * x + k * x^3 on 0..1, preserving sign. Gentle near the center, full speed at the edge. */
export function applyExpo(value: number, expo: number = EXPO): number {
  const magnitude = Math.min(1, Math.abs(value));
  const shaped = (1 - expo) * magnitude + expo * magnitude ** 3;
  return Math.sign(value) * shaped;
}

/**
 * Turn a finger offset into pan/tilt speeds.
 *
 * `dx`, `dy` are the offset from the center as a fraction of the radius, in screen coordinates (y grows
 * downward), already clamped to the unit circle by the caller. `previousSnap` is the snap state from the
 * previous call, which is what gives the axis snap its hysteresis: once snapped, the drag has to leave a
 * wider cone before the other axis comes back, so a finger wobbling on the boundary does not flicker.
 */
export function shapeStick(dx: number, dy: number, previousSnap: SnapAxis): ShapedStick {
  const distance = Math.min(1, Math.hypot(dx, dy));
  if (distance < DEAD_ZONE) return { pan: 0, tilt: 0, snap: null };

  // Speed grows from 0 at the edge of the dead zone to 1 at the edge of the stick.
  const magnitude = applyExpo((distance - DEAD_ZONE) / (1 - DEAD_ZONE));

  const degreesFromHorizontal = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
  const horizontalLimit = AXIS_SNAP_DEGREES + (previousSnap === "pan" ? AXIS_SNAP_HYSTERESIS_DEGREES : 0);
  const verticalLimit = AXIS_SNAP_DEGREES + (previousSnap === "tilt" ? AXIS_SNAP_HYSTERESIS_DEGREES : 0);

  // A snapped axis gets the full magnitude, not magnitude * cos(a few degrees), so snapping never slows the move.
  if (degreesFromHorizontal < horizontalLimit) return { pan: quantize(Math.sign(dx) * magnitude), tilt: 0, snap: "pan" };
  if (90 - degreesFromHorizontal < verticalLimit) return { pan: 0, tilt: quantize(-Math.sign(dy) * magnitude), snap: "tilt" };

  const angle = Math.atan2(dy, dx);
  return { pan: quantize(Math.cos(angle) * magnitude), tilt: quantize(-Math.sin(angle) * magnitude), snap: null };
}

/**
 * Move `current` toward `target` by at most one tick's worth of speed change (slew-rate limit).
 *
 * Speed may RISE slowly (RAMP_UP_SECONDS for 0 to 1) so a firm touch cannot start the camera at full
 * speed, and FALL faster (RAMP_DOWN_SECONDS) so easing off feels responsive. Reversing direction slows
 * through zero first at the faster rate, then accelerates the other way, rather than swinging across.
 * Releasing the finger is not handled here: the caller stops the camera at once.
 */
export function rampToward(current: number, target: number, dtSeconds: number): number {
  if (current === target) return target;

  const sameDirection = current === 0 || Math.sign(current) === Math.sign(target);
  const accelerating = target !== 0 && sameDirection && Math.abs(target) > Math.abs(current);
  const limit = dtSeconds / (accelerating ? RAMP_UP_SECONDS : RAMP_DOWN_SECONDS);

  // When reversing (or heading for zero from the other side), the immediate goal is zero.
  const goal = sameDirection ? target : 0;
  const delta = goal - current;
  if (Math.abs(delta) <= limit) return goal;
  return current + Math.sign(delta) * limit;
}
