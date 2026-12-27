/**
 * Which layout the camera controls use, from the space they have (video-control-and-preview Req 4.4, 4.5).
 *
 * One pure function serves the dashboard widget and the modal, so the thresholds live in one place and can
 * be tested with plain tables. Every size is in rem (steering §10): callers convert the measured px with
 * `pxToRem` at the current root font size, so the same widget picks the same layout on a scaled tablet.
 *
 * The three layouts:
 *  - "wide":    video on the left, a side column (camera selector, joystick, zoom) on the right,
 *               presets and the secondary controls under the video. For landscape space.
 *  - "stacked": one column: selector, video, presets, joystick + zoom, secondary controls. For portrait or
 *               narrow space, including a phone.
 *  - "compact": the video alone (tap opens the modal). Only when the controls cannot fit at touch size.
 *
 * The rows below are ESTIMATES of fixed row heights, used to decide whether things fit and how wide the video
 * may be. They are checked against the real layout in the Playwright camera specs. If they are a little off,
 * the layout scrolls instead of hiding a control (see `.camera-layout` CSS), so a wrong estimate costs a
 * scrollbar, not a missing preset.
 */

export type CameraLayoutMode = "compact" | "stacked" | "wide";

export interface CameraLayout {
  mode: CameraLayoutMode;
  /** Largest width the 16:9 video may take, in rem, so the video and the rows around it fit. Null in compact mode. */
  videoMaxWidthRem: number | null;
}

export interface CameraLayoutInput {
  widthRem: number;
  /** Null when the height is not bounded (the modal: its height follows its content). Only the width then decides. */
  heightRem: number | null;
  presetCount: number;
  /** A joystick and/or zoom slider is shown. */
  hasPad: boolean;
  /** Height of the Reset PTZ / focus / toggles block including the gap above it, in rem; 0 when none is shown. See `secondaryBlockRem`. */
  secondaryRem: number;
}

// ── Fixed row sizes (rem) ────────────────────────────────────────────────────

/** Camera selector row (2.5rem select + 0.75rem gap). */
export const SELECTOR_ROW_REM = 3.25;
/** Joystick diameter. Comfortably above the 7.5rem minimum of Req 5.2 and big enough for a thumb. */
export const JOYSTICK_REM = 11;
/** Joystick + zoom row (diameter + 0.75rem gap). */
export const PAD_ROW_REM = JOYSTICK_REM + 0.75;
/** Reset PTZ and the focus slider share one row (they wrap onto two only when very narrow, which scrolls). */
export const SECONDARY_ACTION_ROW_REM = 2.75;
export const SECONDARY_FOCUS_ROW_REM = 3.25;
/** One row of toggles (2.75rem tall, two per row). */
export const TOGGLE_ROW_REM = 2.75;
export const TOGGLES_PER_ROW = 2;
export const SECONDARY_GAP_REM = 0.375;
/** One preset button row is 2.75rem tall; at most two rows show before the list scrolls (Req 8.1). */
export const PRESET_BUTTON_REM = 2.75;
export const PRESET_GAP_REM = 0.5;
/** Keep in sync with the `minmax(6rem, 1fr)` in `.camera-controls-presets`. Small enough that two fit in the wide layout's narrowest column even with a scrollbar. */
export const PRESET_MIN_WIDTH_REM = 6;
export const MAX_PRESET_ROWS = 2;
/** Gap between the video and the row under it. */
export const ROW_GAP_REM = 0.75;
/** Side column of the wide layout: joystick + gap + 2.75rem zoom column (Req 5.4) + the gap to the video. */
export const SIDE_COLUMN_REM = JOYSTICK_REM + 0.75 + 2.75 + 0.75;

// ── Thresholds ───────────────────────────────────────────────────────────────

/** Narrowest video worth showing next to or above controls. */
export const MIN_VIDEO_WIDTH_REM = 11;
const MIN_VIDEO_HEIGHT_REM = (MIN_VIDEO_WIDTH_REM * 9) / 16;
/** Never grow the video past the stream's own width (960 px = 60rem at a 16 px root): past that it is only upscaling. */
export const MAX_VIDEO_WIDTH_REM = 60;
/** Wide needs to be clearly landscape; a near-square area stacks instead. */
export const WIDE_MIN_ASPECT = 1.3;
export const STACKED_MIN_WIDTH_REM = 16;
/** With no height to go on (the modal), at least this wide counts as landscape-sized. A phone in portrait is far narrower. */
export const MODAL_WIDE_MIN_WIDTH_REM = 40;

const VIDEO_ASPECT = 16 / 9;

/** Height of the presets block for a given column width: up to two rows of buttons, plus the gap above it. Zero with no presets. */
export function presetsBlockRem(columnWidthRem: number, presetCount: number): number {
  if (presetCount <= 0) return 0;
  const perRow = Math.max(1, Math.floor((columnWidthRem + PRESET_GAP_REM) / (PRESET_MIN_WIDTH_REM + PRESET_GAP_REM)));
  const rows = Math.min(MAX_PRESET_ROWS, Math.ceil(presetCount / perRow));
  return rows * PRESET_BUTTON_REM + (rows - 1) * PRESET_GAP_REM + ROW_GAP_REM;
}

/**
 * Height of the secondary controls block (Reset PTZ + focus on one row, then the toggles), including the gap above.
 * Zero when there is nothing to show. An admin sees all three kinds; a volunteer usually only Reset PTZ.
 */
export function secondaryBlockRem(parts: { reset: boolean; focus: boolean; toggleCount: number }): number {
  const actionRow = parts.focus ? SECONDARY_FOCUS_ROW_REM : parts.reset ? SECONDARY_ACTION_ROW_REM : 0;
  const toggleRows = parts.toggleCount > 0 ? Math.ceil(parts.toggleCount / TOGGLES_PER_ROW) * TOGGLE_ROW_REM : 0;
  if (actionRow === 0 && toggleRows === 0) return 0;
  const between = actionRow > 0 && toggleRows > 0 ? SECONDARY_GAP_REM : 0;
  return ROW_GAP_REM + actionRow + between + toggleRows;
}

export function computeCameraLayout(input: CameraLayoutInput): CameraLayout {
  const { widthRem, heightRem, presetCount, hasPad, secondaryRem } = input;
  const padRem = hasPad ? PAD_ROW_REM : 0;

  // ── Wide ──
  const videoColumnRem = widthRem - SIDE_COLUMN_REM;
  const belowVideoRem = presetsBlockRem(videoColumnRem, presetCount) + secondaryRem;
  const sideColumnHeightRem = SELECTOR_ROW_REM + padRem;
  const wideFitsWidth = videoColumnRem >= MIN_VIDEO_WIDTH_REM;
  const wideFitsHeight =
    heightRem === null
      ? widthRem >= MODAL_WIDE_MIN_WIDTH_REM
      : widthRem / heightRem >= WIDE_MIN_ASPECT && heightRem >= Math.max(sideColumnHeightRem, belowVideoRem + MIN_VIDEO_HEIGHT_REM);
  if (wideFitsWidth && wideFitsHeight) {
    const byHeight = heightRem === null ? Infinity : (heightRem - belowVideoRem) * VIDEO_ASPECT;
    return { mode: "wide", videoMaxWidthRem: Math.max(MIN_VIDEO_WIDTH_REM, Math.min(videoColumnRem, byHeight, MAX_VIDEO_WIDTH_REM)) };
  }

  // ── Stacked ──
  const stackedBelowVideoRem = SELECTOR_ROW_REM + presetsBlockRem(widthRem, presetCount) + padRem + secondaryRem;
  const stackedFits = widthRem >= STACKED_MIN_WIDTH_REM && (heightRem === null || heightRem >= stackedBelowVideoRem + MIN_VIDEO_HEIGHT_REM);
  if (stackedFits) {
    const byHeight = heightRem === null ? Infinity : (heightRem - stackedBelowVideoRem) * VIDEO_ASPECT;
    return { mode: "stacked", videoMaxWidthRem: Math.max(MIN_VIDEO_WIDTH_REM, Math.min(widthRem, byHeight, MAX_VIDEO_WIDTH_REM)) };
  }

  return { mode: "compact", videoMaxWidthRem: null };
}
