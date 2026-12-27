import { useRef, useCallback, useEffect } from "react";
import { useSocket } from "../providers/SocketProvider";
import { CTS_CAMERA_PTZ_MOVE_START, CTS_CAMERA_PTZ_MOVE_KEEPALIVE, CTS_CAMERA_PTZ_MOVE_STOP } from "@invisible-av-booth/shared";
import { logger } from "../logger";
import { quantize, rampToward } from "../utils/ptzMath";
import { KEEPALIVE_INTERVAL_MS, UPDATE_INTERVAL_MS } from "../utils/ptzTuning";

export interface UsePtzMoveResult {
  startMove: (cameraId: string, pan: number, tilt: number) => void;
  updateMove: (pan: number, tilt: number) => void;
  stopMove: () => void;
}

interface Speeds {
  pan: number;
  tilt: number;
}

/**
 * Drives one PTZ move session: start, a stream of speed updates, stop (video-control-and-preview Req 5.3, 5.18).
 *
 * The joystick hands over the speed it WANTS (`startMove` / `updateMove`). This hook sends the speed the
 * camera is allowed to have right now: it ramps toward the wanted speed on a fixed tick (a slew-rate limit,
 * see `rampToward`), so starts and stops ease in and a firm touch cannot jerk the camera to full speed.
 *
 * Why a tick and not "send on every pointer move": the ramp needs a clock anyway, and one 40 ms loop gives
 * both the ramp and a cap on how often updates go out.
 *
 * Why speed changes are sent as soon as the next tick finds one (not on the keepalive): the keepalive used to
 * be the only thing that carried new speeds, so easing the stick back reached the camera up to 200 ms late.
 * The keepalive remains, but only as the dead-man's switch: the backend stops the camera after 750 ms of
 * silence, so a speed is re-sent at least every KEEPALIVE_INTERVAL_MS even when it has not changed.
 *
 * Releasing the finger is NOT ramped: `stopMove` stops at once. A gentle stop is the camera's own job; a
 * delayed stop is how a camera runs past where you meant to leave it.
 */
export function usePtzMove(): UsePtzMoveResult {
  const socket = useSocket();
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cameraIdRef = useRef<string>("");
  const targetRef = useRef<Speeds>({ pan: 0, tilt: 0 });
  const currentRef = useRef<Speeds>({ pan: 0, tilt: 0 });
  const lastSentRef = useRef<Speeds>({ pan: 0, tilt: 0 });
  const lastSentAtRef = useRef(0);
  const activeRef = useRef(false);

  const cleanup = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    activeRef.current = false;
  }, []);

  const startMove = useCallback(
    (cameraId: string, pan: number, tilt: number) => {
      if (!socket) {
        logger.warn("PTZ move:start — no socket");
        return;
      }
      if (!socket.connected) {
        logger.warn("PTZ move:start — socket disconnected");
        return;
      }
      cleanup();
      cameraIdRef.current = cameraId;
      targetRef.current = { pan, tilt };
      activeRef.current = true;

      // The first speed is already one ramp step above zero, so the camera starts moving at once but gently.
      const dt = UPDATE_INTERVAL_MS / 1000;
      currentRef.current = { pan: rampToward(0, pan, dt), tilt: rampToward(0, tilt, dt) };
      const first = { pan: quantize(currentRef.current.pan), tilt: quantize(currentRef.current.tilt) };
      lastSentRef.current = first;
      lastSentAtRef.current = Date.now();
      socket.emit(CTS_CAMERA_PTZ_MOVE_START, { cameraId, pan: first.pan, tilt: first.tilt });
      logger.debug("PTZ move:start", { context: { cameraId, pan: first.pan, tilt: first.tilt } });

      intervalRef.current = setInterval(() => {
        if (!activeRef.current) return;
        const step = UPDATE_INTERVAL_MS / 1000;
        currentRef.current = {
          pan: rampToward(currentRef.current.pan, targetRef.current.pan, step),
          tilt: rampToward(currentRef.current.tilt, targetRef.current.tilt, step),
        };
        const speeds = { pan: quantize(currentRef.current.pan), tilt: quantize(currentRef.current.tilt) };
        const changed = speeds.pan !== lastSentRef.current.pan || speeds.tilt !== lastSentRef.current.tilt;
        const now = Date.now();
        if (changed || now - lastSentAtRef.current >= KEEPALIVE_INTERVAL_MS) {
          socket.emit(CTS_CAMERA_PTZ_MOVE_KEEPALIVE, { cameraId: cameraIdRef.current, pan: speeds.pan, tilt: speeds.tilt });
          lastSentRef.current = speeds;
          lastSentAtRef.current = now;
        }
      }, UPDATE_INTERVAL_MS);
    },
    [socket, cleanup],
  );

  const updateMove = useCallback((pan: number, tilt: number) => {
    // Only the wanted speed changes here; the next tick ramps toward it and sends it.
    targetRef.current = { pan, tilt };
  }, []);

  const stopMove = useCallback(() => {
    if (!socket || !activeRef.current) return;
    cleanup();
    socket.emit(CTS_CAMERA_PTZ_MOVE_STOP, { cameraId: cameraIdRef.current });
    logger.debug("PTZ move:stop", { context: { cameraId: cameraIdRef.current } });
  }, [socket, cleanup]);

  useEffect(() => cleanup, [cleanup]);

  return { startMove, updateMove, stopMove };
}
