import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { applyExpo, quantize, rampToward, shapeStick } from "./ptzMath";
import { AXIS_SNAP_DEGREES, AXIS_SNAP_HYSTERESIS_DEGREES, DEAD_ZONE, QUANTIZATION, RAMP_DOWN_SECONDS, RAMP_UP_SECONDS, UPDATE_INTERVAL_MS } from "./ptzTuning";

const TICK = UPDATE_INTERVAL_MS / 1000;

/** A finger offset at a given distance (fraction of the radius) and angle (degrees from horizontal, screen coordinates). */
function offset(distance: number, degrees: number): { dx: number; dy: number } {
  const radians = (degrees * Math.PI) / 180;
  return { dx: distance * Math.cos(radians), dy: -distance * Math.sin(radians) };
}

describe("quantize", () => {
  it.each`
    value    | expected
    ${0.02}  | ${0}
    ${0.026} | ${0.05}
    ${0.51}  | ${0.5}
    ${-0.26} | ${-0.25}
    ${1}     | ${1}
  `("quantize($value) = $expected", ({ value, expected }) => {
    expect(quantize(value)).toBeCloseTo(expected, 10);
  });

  it("returns clean decimals, not floating-point noise", () => {
    expect(quantize(0.3)).toBe(0.3);
    expect(quantize(0.7)).toBe(0.7);
    expect(quantize(0.15)).toBe(0.15);
  });

  it("never returns negative zero", () => {
    expect(Object.is(quantize(-0.001), 0)).toBe(true);
  });
});

describe("applyExpo", () => {
  it("is gentle near the center and still reaches full speed", () => {
    expect(applyExpo(0.5)).toBeLessThan(0.3);
    expect(applyExpo(1)).toBeCloseTo(1, 10);
    expect(applyExpo(0)).toBe(0);
  });

  it("is linear when expo is 0 and cubic when expo is 1", () => {
    expect(applyExpo(0.5, 0)).toBeCloseTo(0.5, 10);
    expect(applyExpo(0.5, 1)).toBeCloseTo(0.125, 10);
  });

  it("keeps the sign", () => {
    expect(applyExpo(-0.5)).toBeCloseTo(-applyExpo(0.5), 10);
  });

  it("is monotonic and bounded on 0..1 (property)", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (a, b) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        expect(applyExpo(low)).toBeLessThanOrEqual(applyExpo(high) + 1e-12);
        expect(applyExpo(high)).toBeLessThanOrEqual(1 + 1e-12);
      }),
    );
  });
});

describe("shapeStick", () => {
  it("does nothing inside the dead zone", () => {
    expect(shapeStick(0, 0, null)).toEqual({ pan: 0, tilt: 0, snap: null });
    const justInside = offset(DEAD_ZONE - 0.01, 45);
    expect(shapeStick(justInside.dx, justInside.dy, null)).toEqual({ pan: 0, tilt: 0, snap: null });
  });

  it("starts from zero at the edge of the dead zone and reaches full speed at the edge of the stick", () => {
    const edge = offset(DEAD_ZONE + 0.001, 0);
    expect(Math.abs(shapeStick(edge.dx, edge.dy, null).pan)).toBeLessThanOrEqual(QUANTIZATION);
    const full = offset(1, 0);
    expect(shapeStick(full.dx, full.dy, null).pan).toBeCloseTo(1, 10);
  });

  it.each`
    degrees | expectedPanSign | expectedTiltSign
    ${45}   | ${1}            | ${1}
    ${135}  | ${-1}           | ${1}
    ${225}  | ${-1}           | ${-1}
    ${315}  | ${1}            | ${-1}
  `(
    "a drag at $degrees degrees moves pan $expectedPanSign and tilt $expectedTiltSign (up is positive tilt)",
    ({ degrees, expectedPanSign, expectedTiltSign }) => {
      const { dx, dy } = offset(0.8, degrees);
      const shaped = shapeStick(dx, dy, null);
      expect(Math.sign(shaped.pan)).toBe(expectedPanSign);
      expect(Math.sign(shaped.tilt)).toBe(expectedTiltSign);
      expect(shaped.snap).toBeNull();
    },
  );

  describe("axis snap", () => {
    it.each`
      degrees                       | expectedSnap | expectedPan | expectedTilt
      ${0}                          | ${"pan"}     | ${1}        | ${0}
      ${AXIS_SNAP_DEGREES - 1}      | ${"pan"}     | ${1}        | ${0}
      ${AXIS_SNAP_DEGREES + 1}      | ${null}      | ${1}        | ${1}
      ${90}                         | ${"tilt"}    | ${0}        | ${1}
      ${90 - AXIS_SNAP_DEGREES + 1} | ${"tilt"}    | ${0}        | ${1}
      ${90 - AXIS_SNAP_DEGREES - 1} | ${null}      | ${1}        | ${1}
    `("a full drag at $degrees degrees snaps to $expectedSnap", ({ degrees, expectedSnap, expectedPan, expectedTilt }) => {
      const { dx, dy } = offset(1, degrees);
      const shaped = shapeStick(dx, dy, null);
      expect(shaped.snap).toBe(expectedSnap);
      // Compare by "is it moving", not exact value: a free diagonal splits the speed between the axes.
      expect(Math.abs(shaped.pan) > 0).toBe(expectedPan !== 0);
      expect(Math.abs(shaped.tilt) > 0).toBe(expectedTilt !== 0);
    });

    it("a snapped axis keeps the full speed instead of losing a little to the angle", () => {
      const { dx, dy } = offset(1, AXIS_SNAP_DEGREES - 1);
      expect(shapeStick(dx, dy, null).pan).toBeCloseTo(1, 10);
    });

    it("stays snapped a few degrees past the limit once snapped (hysteresis), but not when free", () => {
      const justPast = offset(1, AXIS_SNAP_DEGREES + AXIS_SNAP_HYSTERESIS_DEGREES - 1);
      expect(shapeStick(justPast.dx, justPast.dy, "pan").snap).toBe("pan");
      expect(shapeStick(justPast.dx, justPast.dy, null).snap).toBeNull();
      const wayPast = offset(1, AXIS_SNAP_DEGREES + AXIS_SNAP_HYSTERESIS_DEGREES + 1);
      expect(shapeStick(wayPast.dx, wayPast.dy, "pan").snap).toBeNull();
    });

    it("does not flicker when the finger hovers on the boundary (property)", () => {
      fc.assert(
        fc.property(fc.array(fc.double({ min: AXIS_SNAP_DEGREES - 2, max: AXIS_SNAP_DEGREES + 2, noNaN: true }), { minLength: 2, maxLength: 20 }), (angles) => {
          let snap: "pan" | "tilt" | null = null;
          const history: Array<"pan" | "tilt" | null> = [];
          for (const degrees of angles) {
            const { dx, dy } = offset(1, degrees);
            snap = shapeStick(dx, dy, snap).snap;
            history.push(snap);
          }
          // Within the hysteresis band, once snapped the drag stays snapped for every angle inside the wider cone.
          const firstSnapped = history.indexOf("pan");
          if (firstSnapped >= 0) {
            for (let index = firstSnapped; index < history.length; index++) {
              expect(history[index]).toBe("pan");
            }
          }
        }),
      );
    });
  });

  it("output is always within -1..1 and on the quantization grid (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.constantFrom<"pan" | "tilt" | null>("pan", "tilt", null),
        (dx, dy, snap) => {
          const shaped = shapeStick(dx, dy, snap);
          for (const speed of [shaped.pan, shaped.tilt]) {
            expect(Math.abs(speed)).toBeLessThanOrEqual(1 + 1e-9);
            const steps = speed / QUANTIZATION;
            expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
          }
        },
      ),
    );
  });

  it("speed never decreases as the finger moves outward along a fixed direction (property)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 360, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (degrees, a, b) => {
          const [near, far] = a <= b ? [a, b] : [b, a];
          const nearStick = offset(near, degrees);
          const farStick = offset(far, degrees);
          const nearShaped = shapeStick(nearStick.dx, nearStick.dy, null);
          const farShaped = shapeStick(farStick.dx, farStick.dy, null);
          expect(Math.hypot(farShaped.pan, farShaped.tilt)).toBeGreaterThanOrEqual(Math.hypot(nearShaped.pan, nearShaped.tilt) - QUANTIZATION * 1.5);
        },
      ),
    );
  });
});

describe("rampToward", () => {
  it("rises at the up rate", () => {
    expect(rampToward(0, 1, TICK)).toBeCloseTo(TICK / RAMP_UP_SECONDS, 10);
  });

  it("falls at the (faster) down rate", () => {
    expect(rampToward(1, 0, TICK)).toBeCloseTo(1 - TICK / RAMP_DOWN_SECONDS, 10);
    expect(RAMP_DOWN_SECONDS).toBeLessThan(RAMP_UP_SECONDS);
  });

  it("snaps to the target when within one tick, instead of creeping forever", () => {
    expect(rampToward(0.99, 1, TICK)).toBe(1);
    expect(rampToward(0.01, 0, TICK)).toBe(0);
  });

  it("reaches full speed from rest in about RAMP_UP_SECONDS", () => {
    let speed = 0;
    let ticks = 0;
    while (speed < 1 && ticks < 1000) {
      speed = rampToward(speed, 1, TICK);
      ticks++;
    }
    expect(ticks * TICK).toBeGreaterThanOrEqual(RAMP_UP_SECONDS - TICK);
    expect(ticks * TICK).toBeLessThanOrEqual(RAMP_UP_SECONDS + TICK);
  });

  it("slows through zero when the direction reverses, never jumping across", () => {
    let speed = 0.6;
    const seen: number[] = [];
    for (let tick = 0; tick < 60; tick++) {
      speed = rampToward(speed, -0.6, TICK);
      seen.push(speed);
    }
    const zeroIndex = seen.findIndex((value) => value === 0);
    expect(zeroIndex).toBeGreaterThan(0);
    // Everything before zero is positive and shrinking; everything after is negative.
    expect(seen.slice(0, zeroIndex).every((value) => value > 0)).toBe(true);
    expect(seen.slice(zeroIndex + 1).every((value) => value <= 0)).toBe(true);
    expect(seen[seen.length - 1]).toBeCloseTo(-0.6, 10);
  });

  it("never overshoots the target and never moves more than one tick's worth (property)", () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (current, target) => {
        const next = rampToward(current, target, TICK);
        const biggestStep = TICK / Math.min(RAMP_UP_SECONDS, RAMP_DOWN_SECONDS);
        expect(Math.abs(next - current)).toBeLessThanOrEqual(biggestStep + 1e-9);
        // Moving toward the target (or toward zero when reversing): never past it.
        const goal = current === 0 || Math.sign(current) === Math.sign(target) ? target : 0;
        expect((next - goal) * (current - goal)).toBeGreaterThanOrEqual(-1e-12);
      }),
    );
  });
});
