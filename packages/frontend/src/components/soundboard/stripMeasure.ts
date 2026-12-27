import { MUTE_STATUS_TEXT } from "./MuteButton";

/**
 * Measures how wide a channel strip needs to be, from the real strip in the DOM.
 *
 * Why measure instead of hard-coding a number: part of a strip is sized in pixels that do not follow the dashboard's rem
 * scaling (the MUI fader's thumb and padding). Its minimum width in rem therefore changes with the scale, and with the
 * user's role (the Gain button is power-user only) and the fonts. Only the browser knows the real answer.
 *
 * How: clone the strip into a hidden box whose width is `min-content`, and read that width. The clone carries the same
 * classes, so every CSS rule applies. It is removed again in the same synchronous call, so it is never painted and never
 * visible to tests or screen readers. Two things are normalised so the answer does not drift while the show is running:
 *  - the channel name is removed (it ellipsizes to any width, and long names would inflate the minimum);
 *  - the mute status line is set to its longest text (otherwise muting a channel could change how many strips fit).
 *
 * Returns null when there is nothing to measure or no layout (jsdom reports zero widths), so callers use their fallback.
 */
export function measureStripNeedPx(strip: HTMLElement): number | null {
  const host = strip.parentElement;
  if (!host) return null;

  const clone = strip.cloneNode(true) as HTMLElement;
  // Duplicate ids and test ids must not exist, even briefly: the gain popover anchors on an id.
  for (const element of [clone, ...Array.from(clone.querySelectorAll<HTMLElement>("[id], [data-testid]"))]) {
    element.removeAttribute("id");
    element.removeAttribute("data-testid");
  }
  for (const name of Array.from(clone.querySelectorAll(".soundboard-channel-name"))) name.remove();
  const longest = Object.values(MUTE_STATUS_TEXT).reduce((a, b) => (b.length > a.length ? b : a));
  const statusText = clone.querySelector(".mixer-mute-status-text");
  if (statusText) statusText.textContent = longest;

  const probe = document.createElement("div");
  probe.className = "soundboard-strip-measure";
  probe.setAttribute("aria-hidden", "true");
  probe.appendChild(clone);
  host.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width > 0 ? width : null;
}
