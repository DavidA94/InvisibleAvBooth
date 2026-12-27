/**
 * Joystick feel, in one place (video-control-and-preview Req 5.18, design "Joystick response").
 *
 * These are the numbers to adjust when the camera feels too twitchy or too sluggish; nothing else
 * needs to change. Every value is explained by what it does to the feel, because a future tuner will
 * be adjusting by touch, not by reading the algorithm.
 */

/** Fraction of the joystick radius where nothing moves. Absorbs finger tremor and resting the thumb. */
export const DEAD_ZONE = 0.15;

/**
 * Expo amount (0 = linear, 1 = pure cubic). Higher means a gentler middle and the same top speed:
 * speed = (1 - EXPO) * x + EXPO * x^3. At 0.6, half deflection gives about 0.22 of full speed instead
 * of 0.5, which is where most fine framing happens.
 */
export const EXPO = 0.6;

/** A drag within this many degrees of horizontal or vertical moves only that axis, so a pan stays level. */
export const AXIS_SNAP_DEGREES = 12;

/** Extra degrees of tolerance once snapped, so the axis does not flicker on and off at the boundary. */
export const AXIS_SNAP_HYSTERESIS_DEGREES = 4;

/** Seconds for the commanded speed to rise from 0 to full. Longer is gentler; a firm touch cannot jerk the camera. */
export const RAMP_UP_SECONDS = 0.35;

/** Seconds for the commanded speed to fall from full to 0. Shorter than the rise so easing off feels responsive. */
export const RAMP_DOWN_SECONDS = 0.15;

/** How often the ramp advances and a changed speed is sent. Also the longest a change waits before it is on the wire. */
export const UPDATE_INTERVAL_MS = 40;

/** Speeds are rounded to this step, and only a change of step is sent. Avoids servo chatter from tiny differences. */
export const QUANTIZATION = 0.05;

/** The backend's dead-man's switch stops the camera if it hears nothing for 750 ms; resend at least this often. */
export const KEEPALIVE_INTERVAL_MS = 200;
