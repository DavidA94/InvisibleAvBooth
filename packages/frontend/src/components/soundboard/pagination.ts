// Pure pagination logic for the Sound Board channel strip row (Req 13).
//
// Separated from the component so the boundary math and range labels can be
// unit-tested without a DOM/ResizeObserver.

import { GRID_CELL_SIZE_REM, GRID_GAP_SIZE_REM } from "@invisible-av-booth/shared";

/**
 * How many channel slots fit, and why (Sound Board Req 5.6, 13.2).
 *
 * A channel normally takes ONE GRID COLUMN of the dashboard: a widget C columns wide shows C slots (the last one becomes
 * the pager when channels overflow). But a strip also has a real minimum width, and part of it is in pixels that do not
 * scale with the dashboard's rem scaling (the MUI fader's thumb and padding). On a scaled-down dashboard that minimum,
 * in rem, grows past the column width and the meters spill out of their column. So the slot count is the SMALLER of:
 *   - the grid columns the widget spans (one slot per column), and
 *   - how many strips of their measured minimum width fit in the row.
 * When the second limit wins, a channel takes more than one column's width and the pages re-flow (fewer channels per page).
 *
 * The minimum width is measured from the real strip in the DOM (`measureStripNeedPx`), not hard-coded, so it follows the
 * fonts, the user's role (the Gain button) and the scale. The fallback below is used until the first measurement, and in
 * environments with no layout (jsdom).
 */

/** Used until a measured strip width exists. About what a strip needs at the full 16px root. */
export const FALLBACK_STRIP_NEED_REM = 5.5;
/** Gap between strips: `.soundboard-strip-row { gap }` in SoundBoard.css. Keep in sync. */
export const STRIP_ROW_GAP_REM = 0.75;
/** Padding on EACH side of the strip row: `.soundboard-strip-row { padding }` in SoundBoard.css. Keep in sync. */
export const STRIP_ROW_PADDING_REM = 0.5;
/** The widget's own padding, both sides together (2 × `--space-widget-inner`). A C-column widget's content is C columns minus one gap minus this. */
export const WIDGET_CHROME_REM = 1.5;

export interface PaginationLayout {
  /** True when pagination is required (channels exceed the slots that fit). */
  paginated: boolean;
  /** Channels shown per page (slots that fit, minus one for the pager when paginated). */
  perPage: number;
  /** Total number of pages. */
  pageCount: number;
  /** Slots available: the smaller of the grid columns spanned and the strips of their measured width that fit. */
  slots: number;
}

/** The grid columns a widget of this content width spans (it is 8rem per column, less one gap and the widget's padding). */
export function gridColumnsForWidth(contentWidthRem: number): number {
  const columnPitchRem = GRID_CELL_SIZE_REM + GRID_GAP_SIZE_REM;
  // +0.05 so a width a hair under a whole number of columns (sub-pixel rounding) still counts as that many.
  return Math.max(1, Math.floor((contentWidthRem + GRID_GAP_SIZE_REM + WIDGET_CHROME_REM) / columnPitchRem + 0.05));
}

/** How many strips of `stripNeedRem` fit in a strip row inside a widget of this content width. */
export function stripsThatFit(contentWidthRem: number, stripNeedRem: number): number {
  const rowWidthRem = contentWidthRem - 2 * STRIP_ROW_PADDING_REM;
  return Math.max(1, Math.floor((rowWidthRem + STRIP_ROW_GAP_REM) / (stripNeedRem + STRIP_ROW_GAP_REM)));
}

/**
 * Compute the pagination layout for a given available width and channel count. `stripNeedRem` is the measured minimum
 * strip width (default: the fallback). With overflow the last slot is the pager and perPage = slots − 1, so exactly 3
 * slots with overflow show 2 channels and the pager (Req 5.6 / 13.2).
 */
export function computePaginationLayout(
  availableWidthPx: number,
  channelCount: number,
  rootFontSizePx: number,
  stripNeedRem: number = FALLBACK_STRIP_NEED_REM,
): PaginationLayout {
  // Convert with the CURRENT root font size: dividing by a fixed 16 on a scaled dashboard miscounts (Req 2.10).
  const contentWidthRem = availableWidthPx / rootFontSizePx;
  const slots = Math.min(gridColumnsForWidth(contentWidthRem), stripsThatFit(contentWidthRem, stripNeedRem));

  if (channelCount <= slots) {
    return { paginated: false, perPage: channelCount, pageCount: channelCount === 0 ? 0 : 1, slots };
  }

  const perPage = Math.max(1, slots - 1); // last slot is the pager
  const pageCount = Math.ceil(channelCount / perPage);
  return { paginated: true, perPage, pageCount, slots };
}

/** The 1-based channel indices visible on a given page (page is 0-based). */
export function channelsForPage(page: number, perPage: number, channelCount: number): number[] {
  const start = page * perPage; // 0-based offset
  const channels: number[] = [];
  for (let index = start; index < Math.min(start + perPage, channelCount); index++) {
    channels.push(index + 1); // channels are 1-based
  }
  return channels;
}

/**
 * Label for a range button, e.g. "See channels 4–6 of 9". `page` is the target
 * page the button navigates to (0-based).
 */
export function rangeLabel(page: number, perPage: number, channelCount: number): string {
  const start = page * perPage + 1;
  const end = Math.min((page + 1) * perPage, channelCount);
  return `See channels ${start}–${end} of ${channelCount}`;
}
