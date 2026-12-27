import { describe, it, expect, vi, afterEach } from "vitest";
import { measureStripNeedPx } from "./stripMeasure";

/** A strip like ChannelStrip renders, inside a row, with ids/test ids and a status line. */
function buildStrip(): { row: HTMLElement; strip: HTMLElement } {
  const row = document.createElement("div");
  row.innerHTML = `
    <div class="soundboard-channel-strip" data-testid="soundboard-channel-strip-1">
      <span class="soundboard-channel-name" data-testid="soundboard-channel-name-1">A very long channel name</span>
      <button id="gain-trigger-1">Gain</button>
      <span class="mixer-mute-status-text">Audio: On</span>
    </div>`;
  document.body.appendChild(row);
  return { row, strip: row.querySelector<HTMLElement>(".soundboard-channel-strip")! };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("measureStripNeedPx", () => {
  it("measures a normalised clone and removes it again: no duplicate ids, no name, the longest status text", () => {
    const { row, strip } = buildStrip();
    let seen: HTMLElement | null = null;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("soundboard-strip-measure")) seen = this.cloneNode(true) as HTMLElement;
      return { width: 88, height: 10, x: 0, y: 0, top: 0, left: 0, right: 88, bottom: 10, toJSON: () => ({}) } as DOMRect;
    });

    expect(measureStripNeedPx(strip)).toBe(88);
    // The probe is gone and the real strip is untouched.
    expect(row.querySelector(".soundboard-strip-measure")).toBeNull();
    expect(row.querySelectorAll(".soundboard-channel-strip")).toHaveLength(1);
    expect(strip.querySelector(".mixer-mute-status-text")!.textContent).toBe("Audio: On");
    // What was measured: hidden from assistive tech, no ids or test ids, no name, the longest status ("Audio: Off").
    const probe = seen as HTMLElement | null;
    expect(probe).not.toBeNull();
    expect(probe!.getAttribute("aria-hidden")).toBe("true");
    expect(probe!.querySelector("[id], [data-testid]")).toBeNull();
    expect(probe!.querySelector(".soundboard-channel-name")).toBeNull();
    expect(probe!.querySelector(".mixer-mute-status-text")!.textContent).toBe("Audio: Off");
  });

  it("returns null when there is no layout (zero width, as in jsdom)", () => {
    const { strip } = buildStrip();
    expect(measureStripNeedPx(strip)).toBeNull();
  });

  it("returns null for a strip that is not in the document", () => {
    expect(measureStripNeedPx(document.createElement("div"))).toBeNull();
  });
});
