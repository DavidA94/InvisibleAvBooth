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
 *  - "stacked" (phone, portrait): selector and Reset PTZ share the top row; then the video, and under it a single
 *    column of presets (scrolls) with the joystick to its right, next to the zoom slider; the zoom slider spans the video and joystick rows but not the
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
  /**
   * Stacked layout only: whether the presets sit beside the joystick ("beside", 4 grid columns and wider) or the
   * joystick sits above the presets ("over", narrower than that, where the two side by side would squeeze both). Null
   * in the other layouts.
   */
  stackedPad: StackedPad | null;
}

export type StackedPad = "beside" | "over";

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
/** Wide and stacked layouts: the gap between the presets and the joystick, a little more than the usual control gap so a thumb on the joystick does not land on a preset. It comes out of the presets' width. */
export const WIDE_PAD_GAP_REM = 1.25;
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
/**
 * Wide is for widgets at least 6 grid columns wide (chosen by testing on the tablet with the layout forced on): a 6-column
 * widget's content is 45.75rem, a 5-column one 38rem. The threshold sits just under 6 columns so rounding cannot flip it.
 * Narrower widgets get Stacked or Compact however tall they are.
 */
export const WIDE_MIN_WIDTH_REM = 45;
/** Wide needs to be clearly landscape; a near-square area stacks instead. */
export const WIDE_MIN_ASPECT = 1.25;
/**
 * Stacked: from this content width the presets go beside the joystick (a widget 4 grid columns wide has 29.75rem of
 * content, 3 columns 21.75rem); narrower, the joystick goes above the presets. Chosen with David on the tablet: at 3
 * columns the two side by side are too cramped.
 */
export const STACKED_BESIDE_MIN_WIDTH_REM = 26;
/**
 * Stacked, presets beside the joystick: the joystick and the presets share the width, the joystick taking half of it
 * (less the gap) as long as the video can keep this fraction of the width it would have with the standard joystick.
 * It never goes below JOYSTICK_REM. So 4 and 5 columns follow one rule; it only changes the result for 5.
 */
export const STACKED_VIDEO_KEEP_FRACTION = 0.7;
/** The narrowest stacked layout that is still worth showing, whatever else is on screen. */
export const STACKED_MIN_WIDTH_REM = 16;
/** With no height to go on (the modal), at least this wide counts as landscape-sized. A phone in portrait is far narrower. */
export const MODAL_WIDE_MIN_WIDTH_REM = 40;

const VIDEO_ASPECT = 16 / 9;

/** Height of the focus + toggles block under the video (administrators), including the gap above. Zero when there is nothing to show. */
export function extrasBlockRem(parts: { focus: boolean; toggleCount: number }): number {
  const focusRow = parts.focus ? FOCUS_ROW_REM : 0;
  const toggleRows = parts.toggleCount > 0 ? Math.ceil(parts.toggleCount / TOGGLES_PER_ROW) * TOGGLE_ROW_REM : 0;
  if (focusRow === 0 && toggleRows === 0) return 0;
  return ROW_GAP_REM + focusRow + (focusRow > 0 && toggleRows > 0 ? EXTRAS_GAP_REM : 0) + toggleRows;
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
  const joystickMaxByWidthRem = hasPresets ? mainWidthRem - WIDE_PAD_GAP_REM - presetsMinRem : mainWidthRem;
  const presetsFit = !input.hasJoystick || joystickMaxByWidthRem >= JOYSTICK_MIN_REM;
  // Video first: as wide as the width allows, but never so tall that row 2 loses its minimum height.
  const videoByHeightRem = heightRem === null ? Infinity : (heightRem - secondRowGapRem - secondRowMinRem) * VIDEO_ASPECT;
  const videoRem = Math.min(videoByWidthRem, videoByHeightRem, MAX_VIDEO_WIDTH_REM);
  const wideFitsShape = heightRem === null ? widthRem >= MODAL_WIDE_MIN_WIDTH_REM : widthRem >= WIDE_MIN_WIDTH_REM && widthRem / heightRem >= WIDE_MIN_ASPECT;
  if (videoRem >= MIN_VIDEO_WIDTH_REM && presetsFit && wideFitsShape) {
    // The joystick takes the height left under the video, as large as that allows.
    const leftoverRem = heightRem === null ? MODAL_JOYSTICK_REM : heightRem - (videoRem * 9) / 16 - ROW_GAP_REM;
    const joystickRem = input.hasJoystick ? Math.max(JOYSTICK_MIN_REM, Math.min(leftoverRem, JOYSTICK_MAX_REM, joystickMaxByWidthRem)) : null;
    return { mode: "wide", videoMaxWidthRem: videoRem, joystickRem, stackedPad: null };
  }

  // ── Stacked: header row, video, joystick + presets, extras; zoom beside the video and joystick rows ──
  const headerRem = SELECTOR_HEIGHT_REM + ROW_GAP_REM;
  const hasBoth = input.hasJoystick && hasPresets;
  const stackedPad: StackedPad = hasBoth && widthRem < STACKED_BESIDE_MIN_WIDTH_REM ? "over" : "beside";
  const mainRem = widthRem - zoomRem;
  const stackedVideoByWidthRem = Math.min(mainRem, MAX_VIDEO_WIDTH_REM);
  // Beside: the joystick takes half the width less the gap, unless that squeezes the video too much for the height.
  let stackedJoystickRem = JOYSTICK_REM;
  if (input.hasJoystick && hasPresets && stackedPad === "beside") {
    const halfRem = (mainRem - WIDE_PAD_GAP_REM) / 2;
    const heightRoomRem =
      heightRem === null
        ? Infinity
        : heightRem - headerRem - ROW_GAP_REM - extrasRem - (STACKED_VIDEO_KEEP_FRACTION * Math.max(stackedVideoByWidthRem, MIN_VIDEO_WIDTH_REM) * 9) / 16;
    stackedJoystickRem = Math.max(JOYSTICK_REM, Math.min(halfRem, JOYSTICK_MAX_REM, heightRoomRem));
  }
  // What sits below the video: the joystick row (the presets are beside it, or in a row of their own under it), and the extras.
  const padRowRem = input.hasJoystick ? stackedJoystickRem : hasPresets ? Math.min(JOYSTICK_REM, input.presetCount * (PRESET_BUTTON_REM + PRESET_GAP_REM)) : 0;
  const presetsRowRem = stackedPad === "over" && hasBoth ? ROW_GAP_REM + PRESET_BUTTON_REM : 0;
  const belowVideoRem = (padRowRem > 0 ? ROW_GAP_REM + padRowRem : 0) + presetsRowRem + extrasRem;
  const sideBySideMinRem = input.hasJoystick ? JOYSTICK_REM : 0;
  const stackedMinWidthRem = Math.max(
    STACKED_MIN_WIDTH_REM,
    stackedPad === "beside" ? sideBySideMinRem + (hasBoth ? WIDE_PAD_GAP_REM + STACKED_PRESET_COLUMN_MIN_REM : 0) + zoomRem : JOYSTICK_REM + zoomRem,
  );
  const stackedFits = widthRem >= stackedMinWidthRem && (heightRem === null || heightRem >= headerRem + MIN_VIDEO_HEIGHT_REM + belowVideoRem);
  if (stackedFits) {
    const byHeight = heightRem === null ? Infinity : (heightRem - headerRem - belowVideoRem) * VIDEO_ASPECT;
    return {
      mode: "stacked",
      videoMaxWidthRem: Math.max(MIN_VIDEO_WIDTH_REM, Math.min(stackedVideoByWidthRem, byHeight)),
      joystickRem: input.hasJoystick ? stackedJoystickRem : null,
      stackedPad,
    };
  }

  return { mode: "compact", videoMaxWidthRem: null, joystickRem: null, stackedPad: null };
}
