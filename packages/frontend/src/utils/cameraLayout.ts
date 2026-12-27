/**
 * Which layout the camera controls use, from the space they have (video-control-and-preview Req 4.4, 4.5).
 *
 * One pure function serves the dashboard widget and the modal, so the thresholds live in one place and can
 * be tested with plain tables. Every size is in rem (steering §10): callers convert the measured px with
 * `pxToRem` at the current root font size, so the same widget picks the same layout on a scaled tablet.
 *
 * The layouts:
 *  - "wide" (tablet, landscape):
 *        ┌───────────────────────────┬───────────────┬────┐
 *        │ VIDEO                     │ camera select │    │   row 1: the video, then the selector with
 *        │ (first claim on space)    │ Reset PTZ     │ Z  │          Reset PTZ stacked under it
 *        ├──────────────┬────────────┴───────────────┤ O  │
 *        │ presets      │       JOYSTICK             │ O  │   row 2: presets in two columns (scroll) take what the
 *        │ (2 columns)  │  (square, as large as the  │ M  │          joystick leaves; the joystick takes the height
 *        │              │   leftover height allows)  │    │          left under the video
 *        └──────────────┴────────────────────────────┴────┘
 *    The zoom slider runs the full height of the widget, to the right of both rows. An administrator's focus slider
 *    and toggles go in the selector column under Reset PTZ (which scrolls if they do not fit).
 *  - "stacked" (phone, portrait): selector and Reset PTZ share the top row; then the video, and under it the joystick
 *    with a single column of presets (scrolls) beside it; the zoom slider spans the video and joystick rows but not the
 *    top row. Focus and toggles (admins) go last.
 *  - "compact": the video alone (tap opens the modal). Only when the controls cannot fit at touch size.
 *
 * The row sizes below are ESTIMATES of fixed heights, used to decide whether things fit and how wide the video may be.
 * They are checked against the real layout in the Playwright camera specs. If they are a little off, the layout scrolls
 * (stacked) or the presets list shrinks (wide) instead of hiding a control.
 */

export type CameraLayoutMode = "compact" | "stacked" | "wide";

export interface CameraLayout {
  mode: CameraLayoutMode;
  /** Largest width the 16:9 video may take, in rem, so the video and the rows around it fit. Null in compact mode. */
  videoMaxWidthRem: number | null;
  /**
   * Diameter of the joystick in rem. In the wide layout it is the height left under the video, as large as that allows
   * (within a minimum and maximum), so the joystick is as big as the space lets it be. Null when the layout uses the
   * standard size (stacked, compact, or no joystick).
   */
  joystickRem: number | null;
}

export interface CameraLayoutInput {
  widthRem: number;
  /** Null when the height is not bounded (the modal: its height follows its content). Only the width then decides. */
  heightRem: number | null;
  presetCount: number;
  hasJoystick: boolean;
  hasZoom: boolean;
  /** Reset PTZ is shown (VISCA camera with pan or tilt). */
  hasReset: boolean;
  /** Height of the focus slider and toggles block (administrators only) including the gap above it, in rem; 0 when not shown. See `extrasBlockRem`. Used by the stacked layout; in the wide layout those controls live in the selector column and scroll. */
  extrasRem: number;
}

// ── Fixed sizes (rem) ────────────────────────────────────────────────────────

export const ROW_GAP_REM = 0.75;
/** Camera selector height (the select is 2.5rem tall). */
export const SELECTOR_HEIGHT_REM = 2.5;
/** Reset PTZ button row. */
export const RESET_HEIGHT_REM = 2.5;
/** Standard joystick diameter (stacked layout, and the wide layout when no size is given). Keep in sync with `.ptz-joystick`. */
export const JOYSTICK_REM = 11;
/** The wide layout's joystick is as large as the height under the video allows, within these. The minimum is above the 7.5rem of Req 5.2. */
export const JOYSTICK_MIN_REM = 9;
export const JOYSTICK_MAX_REM = 18;
/** In the modal, whose height is not known, the wide joystick is this size. */
export const MODAL_JOYSTICK_REM = 12;
/** Zoom slider column width (the 2.75rem touch target of Req 5.4). */
export const ZOOM_COLUMN_REM = 2.75;
/** Wide layout: the column to the right of the video (selector, Reset PTZ) has at least this width; the video takes everything else. Keep in sync with `.camera-wide-top`. */
export const SIDE_COLUMN_MIN_REM = 12;
/** Wide layout: two columns of presets, each at least this wide, beside the joystick. */
export const WIDE_PRESET_COLUMN_MIN_REM = 5.5;
/** One preset button row (2.75rem) and the gap between rows. */
export const PRESET_BUTTON_REM = 2.75;
export const PRESET_GAP_REM = 0.5;
/** Stacked layout: the preset column beside the joystick needs at least this to show a name. */
export const STACKED_PRESET_COLUMN_MIN_REM = 5.5;
/** Focus slider row, toggle row, and the gap between them (administrators). */
export const FOCUS_ROW_REM = 3.25;
export const TOGGLE_ROW_REM = 2.75;
export const TOGGLES_PER_ROW = 2;
export const EXTRAS_GAP_REM = 0.375;

// ── Thresholds ───────────────────────────────────────────────────────────────

/** Narrowest video worth showing next to or above controls. */
export const MIN_VIDEO_WIDTH_REM = 11;
const MIN_VIDEO_HEIGHT_REM = (MIN_VIDEO_WIDTH_REM * 9) / 16;
/** Never grow the video past the stream's own width (960 px = 60rem at a 16 px root): past that it is only upscaling. */
export const MAX_VIDEO_WIDTH_REM = 60;
/** Wide needs to be clearly landscape; a near-square area stacks instead. */
export const WIDE_MIN_ASPECT = 1.25;
/** The narrowest stacked layout that is still worth showing, whatever else is on screen. */
export const STACKED_MIN_WIDTH_REM = 16;
/** With no height to go on (the modal), at least this wide counts as landscape-sized. A phone in portrait is far narrower. */
export const MODAL_WIDE_MIN_WIDTH_REM = 40;

const VIDEO_ASPECT = 16 / 9;

/**
 * TEMPORARY, for finding the size at which the wide layout should give way to stacked/compact: when true the wide layout
 * is used at every size, however small. Set it back to false (and remove it) once the switch-over point is chosen.
 * Below the real minimums the content overflows or scrolls instead of fitting, which is expected while testing.
 */
export const FORCE_WIDE_LAYOUT = true;
/** The smallest video width used when the layout is forced wide into a space too small for the normal minimum. */
const FORCED_MIN_VIDEO_WIDTH_REM = 4;

/** Height of the focus + toggles block under the video (administrators), including the gap above. Zero when there is nothing to show. */
export function extrasBlockRem(parts: { focus: boolean; toggleCount: number }): number {
  const focusRow = parts.focus ? FOCUS_ROW_REM : 0;
  const toggleRows = parts.toggleCount > 0 ? Math.ceil(parts.toggleCount / TOGGLES_PER_ROW) * TOGGLE_ROW_REM : 0;
  if (focusRow === 0 && toggleRows === 0) return 0;
  return ROW_GAP_REM + focusRow + (focusRow > 0 && toggleRows > 0 ? EXTRAS_GAP_REM : 0) + toggleRows;
}

/** Height of the row that holds the joystick and the preset column in the stacked layout (zero with neither). */
function stackedPadRowRem(input: CameraLayoutInput): number {
  if (input.hasJoystick) return JOYSTICK_REM;
  if (input.presetCount > 0) return Math.min(JOYSTICK_REM, input.presetCount * (PRESET_BUTTON_REM + PRESET_GAP_REM));
  return 0;
}

export function computeCameraLayout(input: CameraLayoutInput): CameraLayout {
  const { widthRem, heightRem, hasZoom, extrasRem } = input;
  const zoomRem = hasZoom ? ZOOM_COLUMN_REM + ROW_GAP_REM : 0;

  // ── Wide: row 1 = video + selector column; row 2 = presets (2 columns) + joystick; zoom at the right, full height ──
  const mainWidthRem = widthRem - zoomRem;
  const videoByWidthRem = mainWidthRem - SIDE_COLUMN_MIN_REM - ROW_GAP_REM;
  const hasPresets = input.presetCount > 0;
  const hasSecondRow = input.hasJoystick || hasPresets;
  // The least height row 2 may have: a usable joystick, or one row of preset buttons when there is no joystick.
  const secondRowMinRem = input.hasJoystick ? JOYSTICK_MIN_REM : hasPresets ? PRESET_BUTTON_REM : 0;
  const secondRowGapRem = hasSecondRow ? ROW_GAP_REM : 0;
  // The joystick may be at most as wide as leaves room for two preset columns beside it.
  const presetsMinRem = 2 * WIDE_PRESET_COLUMN_MIN_REM + PRESET_GAP_REM;
  const joystickMaxByWidthRem = hasPresets ? mainWidthRem - ROW_GAP_REM - presetsMinRem : mainWidthRem;
  const presetsFit = !input.hasJoystick || joystickMaxByWidthRem >= JOYSTICK_MIN_REM;
  // Video first: as wide as the width allows, but never so tall that row 2 loses its minimum height.
  const videoByHeightRem = heightRem === null ? Infinity : (heightRem - secondRowGapRem - secondRowMinRem) * VIDEO_ASPECT;
  const fittedVideoRem = Math.min(videoByWidthRem, videoByHeightRem, MAX_VIDEO_WIDTH_REM);
  const videoRem = FORCE_WIDE_LAYOUT ? Math.max(fittedVideoRem, FORCED_MIN_VIDEO_WIDTH_REM) : fittedVideoRem;
  const wideFitsShape = heightRem === null ? widthRem >= MODAL_WIDE_MIN_WIDTH_REM : widthRem / heightRem >= WIDE_MIN_ASPECT;
  if (FORCE_WIDE_LAYOUT || (videoRem >= MIN_VIDEO_WIDTH_REM && presetsFit && wideFitsShape)) {
    // The joystick takes the height left under the video, as large as that allows.
    const leftoverRem = heightRem === null ? MODAL_JOYSTICK_REM : heightRem - (videoRem * 9) / 16 - ROW_GAP_REM;
    const joystickRem = input.hasJoystick ? Math.max(JOYSTICK_MIN_REM, Math.min(leftoverRem, JOYSTICK_MAX_REM, joystickMaxByWidthRem)) : null;
    return { mode: "wide", videoMaxWidthRem: videoRem, joystickRem };
  }

  // ── Stacked: header row, video, joystick + presets row, extras; zoom beside the video and joystick rows ──
  const headerRem = SELECTOR_HEIGHT_REM + ROW_GAP_REM;
  const padRowRem = stackedPadRowRem(input);
  const belowVideoRem = (padRowRem > 0 ? ROW_GAP_REM + padRowRem : 0) + extrasRem;
  const stackedMinWidthRem = Math.max(
    STACKED_MIN_WIDTH_REM,
    (input.hasJoystick ? JOYSTICK_REM : 0) + (input.presetCount > 0 && input.hasJoystick ? ROW_GAP_REM + STACKED_PRESET_COLUMN_MIN_REM : 0) + zoomRem,
  );
  const stackedFits = widthRem >= stackedMinWidthRem && (heightRem === null || heightRem >= headerRem + MIN_VIDEO_HEIGHT_REM + belowVideoRem);
  if (stackedFits) {
    const byWidth = widthRem - zoomRem;
    const byHeight = heightRem === null ? Infinity : (heightRem - headerRem - belowVideoRem) * VIDEO_ASPECT;
    return { mode: "stacked", videoMaxWidthRem: Math.max(MIN_VIDEO_WIDTH_REM, Math.min(byWidth, byHeight, MAX_VIDEO_WIDTH_REM)), joystickRem: null };
  }

  return { mode: "compact", videoMaxWidthRem: null, joystickRem: null };
}
