import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { PtzJoystick } from "./PtzJoystick";
import { TEST_ID_PTZ_JOYSTICK, TEST_ID_PTZ_JOYSTICK_DOT } from "../../constants/testIds";

function mockRect(el: HTMLElement, rect: Partial<DOMRect>) {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 200,
    height: 200,
    top: 0,
    left: 0,
    right: 200,
    bottom: 200,
    toJSON: () => ({}),
    ...rect,
  });
}

describe("PtzJoystick", () => {
  const onMove = vi.fn();
  const onStart = vi.fn();
  const onStop = vi.fn();

  function renderJoystick(disabled?: { pan?: boolean; tilt?: boolean }) {
    const result = render(<PtzJoystick onMove={onMove} onStart={onStart} onStop={onStop} disabled={disabled} />);
    const joystick = screen.getByTestId(TEST_ID_PTZ_JOYSTICK);
    mockRect(joystick, { left: 0, top: 0, width: 200, height: 200 });
    return { joystick, ...result };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders joystick and dot", () => {
    renderJoystick();
    expect(screen.getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_PTZ_JOYSTICK_DOT)).toBeInTheDocument();
  });

  it("calls onStart on pointerDown outside dead zone", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart.mock.calls[0]![0]).toBeGreaterThan(0); // pan > 0
  });

  it("does not call onStart in dead zone", () => {
    const { joystick } = renderJoystick();
    // Center is at 100,100. Click very close to center (inside dead zone)
    fireEvent.pointerDown(joystick, { clientX: 102, clientY: 100, pointerId: 1 });
    expect(onStart).not.toHaveBeenCalled();
  });

  it("calls onMove on pointerMove after start", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    onMove.mockClear();
    fireEvent.pointerMove(joystick, { clientX: 170, clientY: 100, pointerId: 1 });
    expect(onMove).toHaveBeenCalled();
  });

  it("calls onStop on pointerUp", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(joystick, { pointerId: 1 });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("calls onStop on pointerCancel", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    fireEvent.pointerCancel(joystick, { pointerId: 1 });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("does not call onStop if not active", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerUp(joystick, { pointerId: 1 });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("zeroes pan when pan is disabled", () => {
    const { joystick } = renderJoystick({ pan: true });
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 50, pointerId: 1 });
    expect(onStart).toHaveBeenCalled();
    expect(onStart.mock.calls[0]![0]).toBe(0); // pan = 0
    expect(onStart.mock.calls[0]![1]).not.toBe(0); // tilt != 0
  });

  it("zeroes tilt when tilt is disabled", () => {
    const { joystick } = renderJoystick({ tilt: true });
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 50, pointerId: 1 });
    expect(onStart).toHaveBeenCalled();
    expect(onStart.mock.calls[0]![0]).not.toBe(0); // pan != 0
    expect(onStart.mock.calls[0]![1]).toBe(0); // tilt = 0
  });

  it("clamps to unit circle when pointer is far from center", () => {
    const { joystick } = renderJoystick();
    // Far from center but still within the mocked bounds conceptually
    // With center at 100,100 and radius 100, clientX=200 gives dx=1.0 (edge of circle)
    fireEvent.pointerDown(joystick, { clientX: 200, clientY: 100, pointerId: 1 });
    expect(onStart).toHaveBeenCalled();
    const pan = onStart.mock.calls[0]![0] as number;
    expect(pan).toBeLessThanOrEqual(1);
    expect(pan).toBeGreaterThan(0);
  });

  it("resets dot position on pointerUp", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(joystick, { pointerId: 1 });
    const dot = screen.getByTestId(TEST_ID_PTZ_JOYSTICK_DOT);
    expect(dot.style.left).toBe("50%");
    expect(dot.style.top).toBe("50%");
  });

  it("starts on pointerMove when entering active zone without pointerDown", () => {
    const { joystick } = renderJoystick();
    // Simulate move with button pressed (e.buttons > 0 isn't checked directly, but activeRef is false)
    // pointerMove without prior pointerDown — should start if buttons pressed
    fireEvent.pointerMove(joystick, { clientX: 180, clientY: 100, buttons: 1, pointerId: 1 });
    expect(onStart).toHaveBeenCalled();
  });

  it("does not emit onMove if speed unchanged", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerDown(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    onMove.mockClear();
    // Move to same quantized position
    fireEvent.pointerMove(joystick, { clientX: 180, clientY: 100, pointerId: 1 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it("does not fire onMove or onStart when pointerMove with no buttons and not active", () => {
    const { joystick } = renderJoystick();
    fireEvent.pointerMove(joystick, { clientX: 180, clientY: 100, buttons: 0, pointerId: 1 });
    expect(onStart).not.toHaveBeenCalled();
    expect(onMove).not.toHaveBeenCalled();
  });

  describe("response shaping (Req 5.18)", () => {
    it("is gentle at half deflection and full speed at the edge (expo curve)", () => {
      const { joystick } = renderJoystick();
      // Center (100,100), radius 100. Half deflection along the pan axis.
      fireEvent.pointerDown(joystick, { clientX: 150, clientY: 100, pointerId: 1 });
      const halfPan = onStart.mock.calls[0]![0] as number;
      expect(halfPan).toBeGreaterThan(0);
      expect(halfPan).toBeLessThan(0.3); // a linear stick would give about 0.41 after the dead zone

      fireEvent.pointerUp(joystick, { pointerId: 1 });
      onStart.mockClear();
      fireEvent.pointerDown(joystick, { clientX: 200, clientY: 100, pointerId: 1 });
      expect(onStart.mock.calls[0]![0]).toBeCloseTo(1, 5);
    });

    it("keeps a nearly horizontal drag level: tilt is zero", () => {
      const { joystick } = renderJoystick();
      // 8 degrees above horizontal at 80% deflection.
      fireEvent.pointerDown(joystick, { clientX: 100 + 80 * Math.cos(0.14), clientY: 100 - 80 * Math.sin(0.14), pointerId: 1 });
      const [pan, tilt] = onStart.mock.calls[0]! as [number, number];
      expect(pan).toBeGreaterThan(0);
      expect(tilt).toBe(0);
    });

    it("a clear diagonal drag moves both axes", () => {
      const { joystick } = renderJoystick();
      fireEvent.pointerDown(joystick, { clientX: 100 + 70, clientY: 100 - 70, pointerId: 1 });
      const [pan, tilt] = onStart.mock.calls[0]! as [number, number];
      expect(pan).toBeGreaterThan(0);
      expect(tilt).toBeGreaterThan(0);
    });

    it("forgets the axis snap when the finger lifts, so the next drag starts free", () => {
      const { joystick } = renderJoystick();
      fireEvent.pointerDown(joystick, { clientX: 100 + 80 * Math.cos(0.2), clientY: 100 - 80 * Math.sin(0.2), pointerId: 1 }); // snapped
      fireEvent.pointerUp(joystick, { pointerId: 1 });
      onStart.mockClear();
      // 14 degrees: outside the plain snap cone, inside the hysteresis cone. Free after a lift.
      const radians = (14 * Math.PI) / 180;
      fireEvent.pointerDown(joystick, { clientX: 100 + 80 * Math.cos(radians), clientY: 100 - 80 * Math.sin(radians), pointerId: 1 });
      expect((onStart.mock.calls[0]! as [number, number])[1]).toBeGreaterThan(0);
    });
  });
});
